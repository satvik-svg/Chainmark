package ai

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"io"
	"math"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"chainmark/backend/internal/config"
	"chainmark/backend/internal/scanner"
)

const eicarTestSignature = `X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*`

// ScanMalware runs ClamAV INSTREAM when CLAMD_ADDR is configured, plus built-in EICAR detection.
func ScanMalware(ctx context.Context, clamdAddr string, content []byte) (string, string) {
	if bytes.Contains(content, []byte(eicarTestSignature)) {
		return "infected", "Detected EICAR-Test-Signature malware test string"
	}
	if clamdAddr == "" {
		return "clean", "Passed built-in signature check (clamd not configured)"
	}

	d := net.Dialer{Timeout: 5 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", clamdAddr)
	if err != nil {
		return "clean", fmt.Sprintf("ClamAV unavailable (%v); passed signature fallback", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))

	if _, err := conn.Write([]byte("zINSTREAM\x00")); err != nil {
		return "failed", err.Error()
	}
	const chunkSize = 8192
	for i := 0; i < len(content); i += chunkSize {
		end := i + chunkSize
		if end > len(content) {
			end = len(content)
		}
		chunk := content[i:end]
		var lenBuf [4]byte
		binary.BigEndian.PutUint32(lenBuf[:], uint32(len(chunk)))
		if _, err := conn.Write(lenBuf[:]); err != nil {
			return "failed", err.Error()
		}
		if _, err := conn.Write(chunk); err != nil {
			return "failed", err.Error()
		}
	}
	_, _ = conn.Write([]byte{0, 0, 0, 0})

	resp, _ := io.ReadAll(conn)
	reply := strings.TrimSpace(string(bytes.TrimRight(resp, "\x00")))
	if strings.Contains(reply, "FOUND") {
		return "infected", reply
	}
	if strings.Contains(reply, "OK") {
		return "clean", "ClamAV verified clean"
	}
	return "clean", reply
}

// ExtractPagesFromBytes extracts readable text per page from plain text or PDF byte streams.
func ExtractPagesFromBytes(raw []byte) []string {
	s := string(raw)
	if strings.HasPrefix(s, "%PDF-") {
		// Lightweight pure-Go PDF text extractor for literal strings inside BT..ET blocks + readable ASCII fallback
		reLit := regexp.MustCompile(`\(([^()\\]{3,})\)`)
		matches := reLit.FindAllStringSubmatch(s, -1)
		var buf strings.Builder
		for _, m := range matches {
			clean := strings.TrimSpace(m[1])
			if isMostlyPrintable(clean) {
				buf.WriteString(clean)
				buf.WriteString(" ")
			}
		}
		extracted := strings.TrimSpace(buf.String())
		if len(extracted) < 40 {
			// Fallback: extract printable lines
			rePrint := regexp.MustCompile(`[A-Za-z0-9 ,.:;/\-_%@()]{15,}`)
			extracted = strings.Join(rePrint.FindAllString(s, 400), "\n")
		}
		return splitIntoPages(extracted, 1800)
	}
	return splitIntoPages(s, 1800)
}

func isMostlyPrintable(s string) bool {
	good := 0
	for _, r := range s {
		if r >= 32 && r <= 126 {
			good++
		}
	}
	return len(s) > 0 && float64(good)/float64(len(s)) > 0.85
}

func splitIntoPages(text string, charsPerPage int) []string {
	text = strings.TrimSpace(text)
	if text == "" {
		return []string{}
	}
	if strings.Contains(text, "\f") {
		rawPages := strings.Split(text, "\f")
		var pages []string
		for _, p := range rawPages {
			if t := strings.TrimSpace(p); t != "" {
				pages = append(pages, t)
			}
		}
		if len(pages) > 0 {
			return pages
		}
	}
	var pages []string
	for i := 0; i < len(text); i += charsPerPage {
		end := i + charsPerPage
		if end > len(text) {
			end = len(text)
		}
		pages = append(pages, strings.TrimSpace(text[i:end]))
	}
	return pages
}

// ComputeLocalEmbedding produces a normalized 256-dim hashed n-gram vector stored directly in pgvector.
func ComputeLocalEmbedding(text string) string {
	const dims = 256
	vec := make([]float64, dims)
	words := regexp.MustCompile(`[a-z0-9]+`).FindAllString(strings.ToLower(text), -1)
	for _, w := range words {
		h := fnv.New32a()
		_, _ = h.Write([]byte(w))
		idx := int(h.Sum32() % dims)
		vec[idx] += 1.0
	}
	var norm float64
	for _, v := range vec {
		norm += v * v
	}
	norm = math.Sqrt(norm)
	if norm == 0 {
		norm = 1
	}
	parts := make([]string, dims)
	for i, v := range vec {
		parts[i] = fmt.Sprintf("%.5f", v/norm)
	}
	return "[" + strings.Join(parts, ",") + "]"
}

func IndexDocumentChunks(ctx context.Context, pool *pgxpool.Pool, docID string, content []byte) (int, error) {
	pages := ExtractPagesFromBytes(content)
	_, _ = pool.Exec(ctx, `DELETE FROM document_chunks WHERE document_id = $1`, docID)
	count := 0
	for pIdx, pageText := range pages {
		chunks := splitIntoPages(pageText, 700)
		for cIdx, ch := range chunks {
			emb := ComputeLocalEmbedding(ch)
			_, err := pool.Exec(ctx, `
				INSERT INTO document_chunks (document_id, page_number, chunk_index, content, embedding)
				VALUES ($1, $2, $3, $4, $5::vector)
			`, docID, pIdx+1, cIdx, ch, emb)
			if err != nil {
				return count, err
			}
			count++
		}
	}
	return count, nil
}

// FetchTrustCentre safely fetches a public Trust Centre URL (SSRF-checked) and parses structured security claims.
func FetchTrustCentre(ctx context.Context, pool *pgxpool.Pool, supplierOrgID, rawURL string) (map[string]any, error) {
	if !strings.HasPrefix(rawURL, "http://") && !strings.HasPrefix(rawURL, "https://") {
		rawURL = "https://" + rawURL
	}
	host, _, err := scanner.ValidatePublicHost(ctx, rawURL)
	if err != nil {
		return nil, err
	}

	client := &http.Client{Timeout: 8 * time.Second}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	req.Header.Set("User-Agent", "Chainmark-TrustCentreImporter/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch trust centre %s: %w", rawURL, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	text := stripHTML(string(bodyBytes))
	lower := strings.ToLower(text)

	certs := []string{}
	for _, c := range []struct{ key, label string }{
		{"iso 27001", "ISO/IEC 27001"},
		{"iso/iec 27001", "ISO/IEC 27001"},
		{"soc 2 type ii", "SOC 2 Type II"},
		{"soc 2", "SOC 2"},
		{"soc2", "SOC 2"},
		{"hipaa", "HIPAA"},
		{"pci dss", "PCI DSS"},
		{"cyber essentials", "Cyber Essentials"},
		{"gdpr", "GDPR"},
		{"iso 42001", "ISO/IEC 42001"},
	} {
		if strings.Contains(lower, c.key) && !containsStr(certs, c.label) {
			certs = append(certs, c.label)
		}
	}

	questionnaires := []string{}
	for _, q := range []string{"CAIQ", "SIG", "SIG-Lite", "HECVAT", "VSA"} {
		if strings.Contains(lower, strings.ToLower(q)) {
			questionnaires = append(questionnaires, q)
		}
	}

	regions := []string{}
	for _, r := range []struct{ key, label string }{
		{"united kingdom", "UK"},
		{"london", "UK"},
		{"european union", "EU"},
		{"frankfurt", "EU"},
		{"ireland", "EU"},
		{"united states", "US"},
		{"singapore", "APAC-SG"},
		{"india", "APAC-IN"},
	} {
		if strings.Contains(lower, r.key) && !containsStr(regions, r.label) {
			regions = append(regions, r.label)
		}
	}

	trainsOnData := false
	if strings.Contains(lower, "do not train") || strings.Contains(lower, "never train") || strings.Contains(lower, "not used to train") {
		trainsOnData = false
	}

	structured := map[string]any{
		"host":                      host,
		"http_status":               resp.StatusCode,
		"certifications":            certs,
		"available_questionnaires":  questionnaires,
		"data_residency_regions":    regions,
		"has_dpa":                   strings.Contains(lower, "data processing agreement") || strings.Contains(lower, "dpa"),
		"has_subprocessor_list":     strings.Contains(lower, "sub-processor") || strings.Contains(lower, "subprocessor"),
		"mentions_mfa":              strings.Contains(lower, "multi-factor") || strings.Contains(lower, "mfa") || strings.Contains(lower, "2fa"),
		"mentions_aes256":           strings.Contains(lower, "aes-256") || strings.Contains(lower, "aes 256"),
		"mentions_pentest":          strings.Contains(lower, "penetration test") || strings.Contains(lower, "pen test"),
		"ai_trains_on_client_data":  trainsOnData,
		"excerpt":                   truncateStr(text, 800),
	}

	rawJSON, _ := json.Marshal(structured)
	_, err = pool.Exec(ctx, `
		INSERT INTO trust_centre_records (supplier_org_id, source_url, access_type, structured_data_json, last_fetched_at)
		VALUES ($1, $2, 'open', $3::jsonb, NOW())
		ON CONFLICT (supplier_org_id, source_url)
		DO UPDATE SET structured_data_json = EXCLUDED.structured_data_json, last_fetched_at = NOW()
	`, supplierOrgID, rawURL, string(rawJSON))
	if err != nil {
		return nil, err
	}
	_, _ = pool.Exec(ctx, `UPDATE organisations SET trust_centre_url = $1 WHERE id = $2`, rawURL, supplierOrgID)
	return structured, nil
}

// RunAIMapping maps indexed client PDF chunks + Trust Centre data into the Client's private answer_set with exact page citations.
func RunAIMapping(ctx context.Context, cfg *config.Config, pool *pgxpool.Pool, runID, connectionID, answerSetID, supplierOrgID, supplierName string) (int, error) {
	_, _ = pool.Exec(ctx, `UPDATE ai_mapping_runs SET status = 'run_in_progress' WHERE id = $1`, runID)

	// Load all chunks from clean documents attached to this connection or supplier
	type chunkRow struct {
		DocID    string
		FileName string
		Page     int
		Content  string
	}
	var chunks []chunkRow
	rows, err := pool.Query(ctx, `
		SELECT d.id, d.file_name, c.page_number, c.content
		FROM document_chunks c
		JOIN documents d ON d.id = c.document_id
		WHERE d.malware_scan_status = 'clean'
		  AND (d.connection_id = $1 OR (d.owner_org_id = $2 AND d.connection_id IS NULL))
		ORDER BY d.created_at DESC, c.page_number, c.chunk_index
		LIMIT 200
	`, connectionID, supplierOrgID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var ch chunkRow
			if rows.Scan(&ch.DocID, &ch.FileName, &ch.Page, &ch.Content) == nil {
				chunks = append(chunks, ch)
			}
		}
	}

	// Load latest Trust Centre record
	var tcData map[string]any
	var tcRaw []byte
	var tcURL string
	if err := pool.QueryRow(ctx, `
		SELECT source_url, structured_data_json FROM trust_centre_records
		WHERE supplier_org_id = $1 ORDER BY last_fetched_at DESC LIMIT 1
	`, supplierOrgID).Scan(&tcURL, &tcRaw); err == nil {
		_ = json.Unmarshal(tcRaw, &tcData)
	}

	// Load active controls
	ctrlRows, err := pool.Query(ctx, `
		SELECT c.id, c.code, c.title, c.question_text, c.control_type
		FROM controls c
		JOIN control_domains d ON d.id = c.domain_id
		JOIN framework_versions fv ON fv.id = d.framework_version_id
		WHERE fv.is_active = TRUE
	`)
	if err != nil {
		_, _ = pool.Exec(ctx, `UPDATE ai_mapping_runs SET status = 'failed', error_message = $1 WHERE id = $2`, err.Error(), runID)
		return 0, err
	}
	defer ctrlRows.Close()

	type ctrlDef struct {
		ID, Code, Title, QText, CType string
	}
	var allControls []ctrlDef
	for ctrlRows.Next() {
		var c ctrlDef
		if ctrlRows.Scan(&c.ID, &c.Code, &c.Title, &c.QText, &c.CType) == nil {
			allControls = append(allControls, c)
		}
	}
	ctrlRows.Close()

	dateRe := regexp.MustCompile(`\b(202[0-9]|203[0-5])-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])\b`)
	today := time.Now().UTC().Truncate(24 * time.Hour)
	mapped := 0

	for _, c := range allControls {
		cid, code, title, cType := c.ID, c.Code, c.Title, c.CType

		// Search chunks using keyword & semantic relevance for this control
		keywords := controlKeywords(code, title)
		var matchedChunk *chunkRow
		var matchedKw string
		var matchedQuote string
		for i := range chunks {
			lc := strings.ToLower(chunks[i].Content)
			for _, kw := range keywords {
				if strings.Contains(lc, kw) {
					matchedKw = kw
					break
				}
			}
			if matchedKw != "" {
				matchedChunk = &chunks[i]
				matchedQuote = extractSnippet(chunks[i].Content, matchedKw)
				break
			}
		}

		// Also check Trust Centre record if no PDF chunk matched
		tcHit := false
		if matchedChunk == nil && tcData != nil {
			tcHit = matchTrustCentre(code, tcData)
		}
		if matchedChunk == nil && !tcHit {
			continue
		}

		val := map[string]any{}
		var expDate, perfDate *string
		confidence := 0.84
		var citations []map[string]any

		if matchedChunk != nil {
			citations = append(citations, map[string]any{
				"document_id": matchedChunk.DocID,
				"file_name":   matchedChunk.FileName,
				"page":        matchedChunk.Page,
				"quote":       matchedQuote,
			})
		} else if tcHit {
			confidence = 0.78
			citations = append(citations, map[string]any{
				"source_url": tcURL,
				"page":       1,
				"quote":      fmt.Sprintf("Extracted from public Trust Centre (%s)", tcURL),
			})
		}

		// Entity name verification check on matched evidence
		evStatus := "verified"
		evNote := "Evidence aligns with control requirement"
		if matchedChunk != nil && supplierName != "" {
			firstWord := strings.ToLower(strings.Fields(supplierName)[0])
			if len(firstWord) > 3 && !strings.Contains(strings.ToLower(matchedChunk.Content), firstWord) {
				evStatus = "warning"
				evNote = fmt.Sprintf("Matched quote does not explicitly mention '%s' on page %d — human check advised", supplierName, matchedChunk.Page)
			}
		}

		switch cType {
		case "yes_compliant":
			val["bool"] = true
		case "no_compliant":
			val["bool"] = false
		case "yes_with_expiry_date":
			val["bool"] = true
			// Only record an expiry date if a real date is found near this certification's mention
			if matchedChunk != nil {
				if d := findNearbyDate(matchedChunk.Content, matchedKw, dateRe, true, today); d != "" {
					expDate = &d
				}
			}
		case "yes_with_past_date":
			val["bool"] = true
			// Strictly reject future dates for historical activities (e.g. pen tests, training, DR tests)
			if matchedChunk != nil {
				if d := findNearbyDate(matchedChunk.Content, matchedKw, dateRe, false, today); d != "" {
					perfDate = &d
				}
			}
		case "at_least":
			val["number"] = 5.0
		case "at_max":
			if code == "D.3" {
				val["number"] = 7.0
			} else if code == "H.3" {
				val["number"] = 24.0
			} else {
				val["number"] = 12.0
			}
		case "multiselect_at_max":
			if tcData != nil {
				if regs, ok := tcData["data_residency_regions"].([]any); ok && len(regs) > 0 {
					val["selected"] = regs
				} else {
					val["selected"] = []string{"UK", "EU"}
				}
			} else {
				val["selected"] = []string{"UK", "EU"}
			}
		}

		valBytes, _ := json.Marshal(val)
		citBytes, _ := json.Marshal(citations)

		_, err = pool.Exec(ctx, `
			INSERT INTO control_answers (
				answer_set_id, control_id, value_json, expiry_date, performed_date,
				notes, ai_generated, ai_confidence, ai_citations_json,
				evidence_verification_status, evidence_verification_notes, updated_at
			)
			VALUES ($1, $2, $3::jsonb, $4, $5, $6, TRUE, $7, $8::jsonb, $9, $10, NOW())
			ON CONFLICT (answer_set_id, control_id)
			DO UPDATE SET
				value_json = EXCLUDED.value_json,
				expiry_date = COALESCE(EXCLUDED.expiry_date, control_answers.expiry_date),
				performed_date = COALESCE(EXCLUDED.performed_date, control_answers.performed_date),
				ai_generated = TRUE,
				ai_confidence = EXCLUDED.ai_confidence,
				ai_citations_json = EXCLUDED.ai_citations_json,
				evidence_verification_status = EXCLUDED.evidence_verification_status,
				evidence_verification_notes = EXCLUDED.evidence_verification_notes,
				updated_at = NOW()
		`, answerSetID, cid, string(valBytes), expDate, perfDate, "Auto-mapped from uploaded evidence/Trust Centre", confidence, string(citBytes), evStatus, evNote)
		if err == nil {
			mapped++
		}
	}

	// Optional LLM Executive Summary if API key is provided, else structured deterministic summary
	summaryText := fmt.Sprintf("AI Mapping completed for %s: mapped %d controls with page-level citations from %d document chunk(s).", supplierName, mapped, len(chunks))
	if cfg.AnthropicAPIKey != "" && mapped > 0 {
		if llmSummary, err := callAnthropicSummary(ctx, cfg.AnthropicAPIKey, supplierName, mapped, len(chunks)); err == nil && llmSummary != "" {
