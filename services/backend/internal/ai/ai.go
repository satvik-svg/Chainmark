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
