package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"chainmark/backend/internal/ai"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/scanner"
	"chainmark/backend/internal/scoring"
)

// Public lead-magnet quick check: drop a vendor domain or trust centre URL -> instant real Go scan + trust parse!
func (s *Server) handlePublicQuickScan(w http.ResponseWriter, r *http.Request) {
	if !s.checkRateLimit("qscan:"+r.RemoteAddr, 5, 1*time.Minute) {
		writeError(w, http.StatusTooManyRequests, "rate limit exceeded: please wait a minute before scanning again")
		return
	}
	var req struct {
		Domain         string `json:"domain"`
		TrustCentreURL string `json:"trust_centre_url"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	req.Domain = strings.TrimSpace(req.Domain)
	if req.Domain == "" {
		writeError(w, http.StatusBadRequest, "domain is required")
		return
	}
	summary, err := scanner.ScanDomain(r.Context(), req.Domain)
	if err != nil {
		msg := err.Error()
		if strings.Contains(msg, "lookup ") || strings.Contains(msg, "no such host") || strings.Contains(msg, ":53") {
			msg = "domain could not be resolved; please enter a valid public domain"
		}
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"scan": summary,
	})
}

func (s *Server) handleListDocuments(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := r.URL.Query().Get("connection_id")
	var query string
	var args []any
	if connID != "" {
		query = `
			SELECT d.id, d.file_name, d.mime_type, d.size_bytes, d.malware_scan_status, d.doc_category, d.expires_at, d.created_at,
			       (SELECT count(*) FROM document_chunks dc WHERE dc.document_id = d.id) AS chunk_count
			FROM documents d
			JOIN connections c ON c.id = $1
			WHERE (d.connection_id = $1 AND c.client_org_id = $2)
			   OR (c.client_org_id=$2 AND d.connection_id IS NULL AND d.owner_org_id = c.supplier_org_id AND c.mode = 'network_connected')
			ORDER BY d.created_at DESC
		`
		args = []any{connID, ac.ActiveOrgID}
	} else {
		query = `
			SELECT d.id, d.file_name, d.mime_type, d.size_bytes, d.malware_scan_status, d.doc_category, d.expires_at, d.created_at,
			       (SELECT count(*) FROM document_chunks dc WHERE dc.document_id = d.id) AS chunk_count
			FROM documents d
			WHERE d.owner_org_id = $1 AND d.connection_id IS NULL
			ORDER BY d.created_at DESC
		`
		args = []any{ac.ActiveOrgID}
	}

	rows, err := s.pool.Query(r.Context(), query, args...)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, mime, scanStatus, cat string
		var size int64
		var exp *time.Time
		var ts time.Time
		var chunks int
		if rows.Scan(&id, &name, &mime, &size, &scanStatus, &cat, &exp, &ts, &chunks) == nil {
			item := map[string]any{
				"id": id, "file_name": name, "mime_type": mime, "size_bytes": size,
				"malware_scan_status": scanStatus, "doc_category": cat, "chunk_count": chunks, "created_at": ts,
			}
			if exp != nil {
				item["expires_at"] = exp.Format("2006-01-02")
			}
			out = append(out, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"documents": out})
}

// Supports both multipart/form-data file upload AND JSON base64/text upload -> runs ClamAV/EICAR check + pgvector indexing!
func (s *Server) handleUploadDocument(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var (
		fileName     string
		mimeType     = "application/pdf"
		docCategory  = "other"
		connectionID string
		expiresAt    string
		rawBytes     []byte
	)

	ct := r.Header.Get("Content-Type")
	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(12 << 20); err != nil {
			writeError(w, http.StatusBadRequest, "failed to parse multipart upload")
			return
		}
		file, hdr, err := r.FormFile("file")
		if err != nil {
			writeError(w, http.StatusBadRequest, "file field is required")
			return
		}
		defer file.Close()
		fileName = hdr.Filename
		if hdr.Header.Get("Content-Type") != "" {
			mimeType = hdr.Header.Get("Content-Type")
		}
		docCategory = r.FormValue("doc_category")
		connectionID = r.FormValue("connection_id")
		expiresAt = r.FormValue("expires_at")
		rawBytes, _ = io.ReadAll(io.LimitReader(file, 10<<20))
	} else {
		var req struct {
			FileName      string `json:"file_name"`
			MimeType      string `json:"mime_type"`
			DocCategory   string `json:"doc_category"`
			ConnectionID  string `json:"connection_id"`
			ExpiresAt     string `json:"expires_at"`
			ContentBase64 string `json:"content_base64"`
			ContentText   string `json:"content_text"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		fileName = strings.TrimSpace(req.FileName)
		if req.MimeType != "" {
			mimeType = req.MimeType
		}
		docCategory = req.DocCategory
		connectionID = req.ConnectionID
		expiresAt = req.ExpiresAt
		if req.ContentBase64 != "" {
			b, err := base64.StdEncoding.DecodeString(req.ContentBase64)
			if err != nil {
				writeError(w, http.StatusBadRequest, "invalid base64 content")
				return
			}
			rawBytes = b
		} else {
			rawBytes = []byte(req.ContentText)
			if mimeType == "application/pdf" && !strings.HasPrefix(req.ContentText, "%PDF-") {
				mimeType = "text/plain"
			}
		}
	}

	if fileName == "" || len(rawBytes) == 0 {
		writeError(w, http.StatusBadRequest, "file_name and non-empty file content are required")
		return
	}
	lowerFN := strings.ToLower(fileName)
	lowerMime := strings.ToLower(mimeType)
	if strings.HasSuffix(lowerFN, ".html") || strings.HasSuffix(lowerFN, ".htm") || strings.HasSuffix(lowerFN, ".svg") || strings.Contains(lowerMime, "text/html") || strings.Contains(lowerMime, "image/svg") {
		writeError(w, http.StatusBadRequest, "HTML and SVG files are not accepted as compliance evidence; upload PDF, TXT, or Markdown")
		return
	}
	docCategory = strings.ToLower(strings.TrimSpace(docCategory))
	if docCategory == "" {
		docCategory = "other"
	}
	if docCategory == "questionnaire" {
		docCategory = "other"
	}
	validCategories := map[string]bool{
		"soc2": true, "iso27001": true, "pentest": true, "policy": true, "dpa": true, "insurance": true, "other": true,
	}
	if !validCategories[docCategory] {
		writeError(w, http.StatusBadRequest, "doc_category must be soc2, iso27001, pentest, policy, dpa, insurance, questionnaire, or other")
		return
	}

	// Verify connection ownership if uploading privately to a connection
	if connectionID != "" {
		var ok bool
		_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND client_org_id = $2)`, connectionID, ac.ActiveOrgID).Scan(&ok)
		if !ok {
			writeError(w, http.StatusForbidden, "cannot upload private docs to a connection you do not own")
			return
		}
	}

	// Step 1: Real malware scan (ClamAV INSTREAM + EICAR signature guard)
	scanStatus, scanDetail := ai.ScanMalware(r.Context(), s.cfg.ClamdAddr, rawBytes)
	if scanStatus == "infected" {
		s.auditLog(r, "document.blocked_malware", "document", fileName, map[string]any{"file_name": fileName, "detail": scanDetail})
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
			"error":               "Upload blocked: malware signature detected (" + scanDetail + ")",
			"malware_scan_status": "infected",
			"malware_scan_detail": scanDetail,
		})
		return
	}
	sum := sha256.Sum256(rawBytes)
	shaHex := hex.EncodeToString(sum[:])

	var exp any
	if expiresAt != "" {
		exp = expiresAt
	}

	// Store extracted readable text only if clean (quarantine infected payloads)
	var storedText string
	if scanStatus == "clean" {
		storedText = strings.Join(ai.ExtractPagesFromBytes(rawBytes), "\n\f\n")
	}

	var docID string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO documents (owner_org_id, connection_id, file_name, mime_type, size_bytes, inline_text_content, file_bytes, sha256_hash, malware_scan_status, doc_category, expires_at, uploaded_by)
		VALUES ($1, NULLIF($2, '')::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULLIF($12, '')::uuid)
		RETURNING id
	`, ac.ActiveOrgID, connectionID, fileName, mimeType, len(rawBytes), storedText, rawBytes, shaHex, scanStatus, docCategory, exp, ac.UserID).Scan(&docID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	chunksIndexed := 0
	if scanStatus == "clean" {
		chunksIndexed, _ = ai.IndexDocumentChunks(r.Context(), s.pool, docID, rawBytes)
	}

	s.auditLog(r, "document.uploaded", "document", docID, map[string]any{
		"file_name": fileName, "malware_scan_status": scanStatus, "chunks_indexed": chunksIndexed,
	})

	status := http.StatusCreated
	if scanStatus == "infected" {
		status = http.StatusUnprocessableEntity
	}
	writeJSON(w, status, map[string]any{
		"id":                  docID,
		"file_name":           fileName,
		"malware_scan_status": scanStatus,
		"malware_scan_detail": scanDetail,
		"chunks_indexed":      chunksIndexed,
		"sha256":              shaHex,
	})
}

func (s *Server) handleDownloadDocument(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var fileName, mime, scanStatus, text string
	var fileBytes []byte
	err := s.pool.QueryRow(r.Context(), `
		SELECT d.file_name, d.mime_type, d.malware_scan_status, COALESCE(d.inline_text_content, ''), d.file_bytes
		FROM documents d
		LEFT JOIN connections c ON c.id = d.connection_id
		WHERE d.id = $1 AND (
			d.owner_org_id = $2 OR
			c.client_org_id = $2 OR
			(d.connection_id IS NULL AND EXISTS(SELECT 1 FROM connections c2 WHERE c2.supplier_org_id = d.owner_org_id AND c2.client_org_id = $2 AND c2.mode = 'network_connected'))
		)
	`, id, ac.ActiveOrgID).Scan(&fileName, &mime, &scanStatus, &text, &fileBytes)
	if err != nil {
		writeError(w, http.StatusNotFound, "document not found or access denied")
		return
	}
	if scanStatus != "clean" {
		writeError(w, http.StatusForbidden, "download blocked: document did not pass malware scan ("+scanStatus+")")
		return
	}
	if r.URL.Query().Get("format") == "json" {
		writeJSON(w, http.StatusOK, map[string]any{"id": id, "file_name": fileName, "mime_type": mime, "content": text})
		return
	}
	safeName := strings.ReplaceAll(fileName, `"`, "")
	if len(fileBytes) > 0 {
		ct := mime
		if ct == "" {
			ct = "application/octet-stream"
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, safeName))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(fileBytes)
		return
	}
	if strings.HasSuffix(strings.ToLower(safeName), ".pdf") {
		safeName = safeName[:len(safeName)-4] + "-extracted.txt"
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, safeName))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(text))
}

// handleFetchTrustCentre imports a trust centre page. Trust-centre records and
// the organisation's trust_centre_url are shared with every client of a network
// supplier, so only the organisation itself, or the client that owns a private
// vendor record, may (re)point them.
func (s *Server) handleFetchTrustCentre(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	supplierOrgID := chi.URLParam(r, "orgId")
	if !isValidUUID(supplierOrgID) {
		writeError(w, http.StatusBadRequest, "invalid organisation id")
		return
	}
	if !s.supplierAccess(r.Context(), ac.ActiveOrgID, supplierOrgID, false) {
		writeError(w, http.StatusForbidden, "only the vendor itself, or the client that owns a private vendor record, can import its trust centre")
		return
	}
	if !s.checkRateLimit("tc-fetch:"+ac.ActiveOrgID, 20, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many trust centre imports; please try again later")
		return
	}
	var req struct {
		URL string `json:"url"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.URL) == "" {
		writeError(w, http.StatusBadRequest, "url is required")
		return
	}
	data, err := ai.FetchTrustCentre(r.Context(), s.pool, supplierOrgID, req.URL)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.auditLog(r, "trust_centre.fetched", "organisation", supplierOrgID, map[string]string{"url": req.URL})
	writeJSON(w, http.StatusOK, map[string]any{"url": req.URL, "structured_data": data})
}

// handleGetTrustCentre returns the latest import for a network organisation, or
// for a private vendor record owned by the caller. Other clients' private
// records stay invisible.
func (s *Server) handleGetTrustCentre(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	supplierOrgID := chi.URLParam(r, "orgId")
	if !isValidUUID(supplierOrgID) {
		writeError(w, http.StatusBadRequest, "invalid organisation id")
		return
	}
	var visible bool
	_ = s.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM organisations WHERE id = $1 AND (is_private_record = FALSE OR private_owner_org_id = $2))
	`, supplierOrgID, ac.ActiveOrgID).Scan(&visible)
	if !visible {
		writeJSON(w, http.StatusOK, map[string]any{"found": false})
		return
	}
	var url, access string
	var raw []byte
	var ts time.Time
	err := s.pool.QueryRow(r.Context(), `
		SELECT source_url, access_type, structured_data_json, last_fetched_at
		FROM trust_centre_records WHERE supplier_org_id = $1 ORDER BY last_fetched_at DESC LIMIT 1
	`, supplierOrgID).Scan(&url, &access, &raw, &ts)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"found": false})
		return
	}
	var data map[string]any
	_ = json.Unmarshal(raw, &data)
	writeJSON(w, http.StatusOK, map[string]any{"found": true, "source_url": url, "access_type": access, "structured_data": data, "last_fetched_at": ts})
}

func (s *Server) handleStartAIMapping(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")

	var aiEnabled bool
	_ = s.pool.QueryRow(r.Context(), `SELECT ai_enabled FROM organisations WHERE id = $1`, ac.ActiveOrgID).Scan(&aiEnabled)
	if !aiEnabled {
		writeError(w, http.StatusForbidden, "AI features are disabled in organisation settings")
		return
	}

	var supplierID, supplierName string
	err := s.pool.QueryRow(r.Context(), `
		SELECT c.supplier_org_id, o.name FROM connections c JOIN organisations o ON o.id = c.supplier_org_id
		WHERE c.id = $1 AND c.client_org_id = $2
	`, connID, ac.ActiveOrgID).Scan(&supplierID, &supplierName)
	if err != nil {
		writeError(w, http.StatusNotFound, "connection not found")
		return
	}

	var fwID string
	_ = s.pool.QueryRow(r.Context(), `SELECT id FROM framework_versions WHERE is_active = TRUE LIMIT 1`).Scan(&fwID)

	// Ensure private client_ai_private answer_set exists for this connection (2-Layer Isolation!)
	var asID string
	err = s.pool.QueryRow(r.Context(), `
		SELECT id FROM answer_sets WHERE connection_id = $1 AND source_layer = 'client_ai_private' LIMIT 1
	`, connID).Scan(&asID)
	if err != nil {
		err = s.pool.QueryRow(r.Context(), `
			INSERT INTO answer_sets (supplier_org_id, connection_id, source_layer, framework_version_id)
			VALUES ($1, $2, 'client_ai_private', $3) RETURNING id
		`, supplierID, connID, fwID).Scan(&asID)
		if err != nil {
			writeServerError(w, err, "request failed; please try again")
			return
		}
	}

	var runID string
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO ai_mapping_runs (connection_id, answer_set_id, status, include_trust_centre)
		VALUES ($1, $2, 'sources_indexing', TRUE) RETURNING id
	`, connID, asID).Scan(&runID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskAIMapping, "default", map[string]string{
		"run_id":          runID,
		"connection_id":   connID,
		"answer_set_id":   asID,
		"supplier_org_id": supplierID,
		"supplier_name":   supplierName,
	})

	// Return updated status
	var status string
	var mappedCount int
	_ = s.pool.QueryRow(r.Context(), `SELECT status, controls_mapped_count FROM ai_mapping_runs WHERE id = $1`, runID).Scan(&status, &mappedCount)
	s.auditLog(r, "ai.mapping_run_started", "connection", connID, map[string]any{"run_id": runID, "status": status, "controls_mapped": mappedCount})
	writeJSON(w, http.StatusAccepted, map[string]any{
		"run_id":                runID,
		"status":                status,
		"controls_mapped_count": mappedCount,
	})
}

func (s *Server) handleGetLatestAIMapping(w http.ResponseWriter, r *http.Request) {
	connID := chi.URLParam(r, "id")
	var id, status string
	var count int
	var errMsg *string
	var started time.Time
	var completed *time.Time
	err := s.pool.QueryRow(r.Context(), `
		SELECT id, status, controls_mapped_count, error_message, started_at, completed_at
		FROM ai_mapping_runs WHERE connection_id = $1 ORDER BY started_at DESC LIMIT 1
	`, connID).Scan(&id, &status, &count, &errMsg, &started, &completed)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"status": "no_answer_set"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"run_id": id, "status": status, "controls_mapped_count": count,
		"error_message": errMsg, "started_at": started, "completed_at": completed,
	})
}

func (s *Server) handleGenerateAISummary(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	if !isValidUUID(connID) {
		writeError(w, http.StatusBadRequest, "invalid connection id")
		return
	}
	report, err := scoring.EvaluateConnection(r.Context(), s.pool, connID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "connection not found")
		} else {
			writeServerError(w, err, "compliance assessment unavailable")
		}
		return
	}
	summary := fmt.Sprintf("Executive Summary for %s (%s): Compliance score %.1f%% (%d compliant, %d failing, %d live scanner contradictions, %d out of scope).",
		report.SupplierName, report.PolicyName, report.ComplianceScore, report.CompliantCount, report.NonCompliantCount, report.ContradictionCount, report.OutOfScopeCount)
	s.auditLog(r, "ai.summary_generated", "connection", connID, map[string]any{"score": report.ComplianceScore, "org_id": ac.ActiveOrgID})
	writeJSON(w, http.StatusOK, map[string]any{"summary": summary, "compliance_score": report.ComplianceScore})
}

func (s *Server) handleGenerateAIReview(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	if !isValidUUID(connID) {
		writeError(w, http.StatusBadRequest, "invalid connection id")
		return
	}

	var aiEnabled bool
	_ = s.pool.QueryRow(r.Context(), `SELECT ai_enabled FROM organisations WHERE id = $1`, ac.ActiveOrgID).Scan(&aiEnabled)
	if !aiEnabled {
		writeError(w, http.StatusForbidden, "AI features are disabled for this organisation")
		return
	}

	report, err := scoring.EvaluateConnection(r.Context(), s.pool, connID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "connection not found")
		} else {
			writeServerError(w, err, "compliance assessment unavailable")
		}
		return
	}

	created := 0
	for _, c := range report.Controls {
		if c.ContradictionDetected {
			_, _ = s.pool.Exec(r.Context(), `
				INSERT INTO ai_review_findings (connection_id, control_id, finding_type, severity, summary_text, recommended_action)
				VALUES ($1, $2, 'contradiction', 'critical', $3, $4)
			`, connID, c.ControlID,
				fmt.Sprintf("[%s %s] Live scanner contradicted self-reported answer: %s", c.Code, c.Title, c.ContradictionDetail),
				"Raise a critical remediation request and demand technical proof before approving onboarding.")
			created++
		} else if c.Status == "NotCompliant" && c.Required {
			_, _ = s.pool.Exec(r.Context(), `
				INSERT INTO ai_review_findings (connection_id, control_id, finding_type, severity, summary_text, recommended_action)
				VALUES ($1, $2, 'gap', $3, $4, $5)
			`, connID, c.ControlID, c.Severity,
				fmt.Sprintf("[%s %s] Non-compliant: %s", c.Code, c.Title, c.Reason),
				fmt.Sprintf("Assign a Remediation Request with a 30-day deadline to resolve %s.", c.Title))
			created++
		} else if c.EvidenceVerification == "warning" {
			_, _ = s.pool.Exec(r.Context(), `
				INSERT INTO ai_review_findings (connection_id, control_id, finding_type, severity, summary_text, recommended_action)
				VALUES ($1, $2, 'evidence_mismatch', 'medium', $3, 'Ask the vendor to upload a certificate explicitly naming their legal entity.')
			`, connID, c.ControlID, fmt.Sprintf("[%s %s] %s", c.Code, c.Title, c.EvidenceVerificationNote))
			created++
		}
	}

	summary := fmt.Sprintf("Executive AI Review for %s: Overall compliance is %.1f%% (%d compliant, %d failing, %d live scanner contradictions).",
		report.SupplierName, report.ComplianceScore, report.CompliantCount, report.NonCompliantCount, report.ContradictionCount)
	_, _ = s.pool.Exec(r.Context(), `
		INSERT INTO ai_review_findings (connection_id, finding_type, severity, summary_text, recommended_action)
		VALUES ($1, 'summary', 'info', $2, 'Use Action Centre to send remediations or request Executive Boss Approval.')
	`, connID, summary)

	s.auditLog(r, "ai.review_generated", "connection", connID, map[string]any{"findings_created": created + 1, "score": report.ComplianceScore})
	writeJSON(w, http.StatusCreated, map[string]any{"summary": summary, "findings_created": created + 1})
}

func (s *Server) handleListAIFindings(w http.ResponseWriter, r *http.Request) {
	connID := chi.URLParam(r, "id")
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, control_id, finding_type, severity, summary_text, recommended_action, analyst_feedback, created_at
		FROM ai_review_findings WHERE connection_id = $1 ORDER BY created_at DESC LIMIT 50
	`, connID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, ftype, sev, sum, rec string
		var cid, fb *string
		var ts time.Time
		if rows.Scan(&id, &cid, &ftype, &sev, &sum, &rec, &fb, &ts) == nil {
			out = append(out, map[string]any{
				"id": id, "control_id": cid, "finding_type": ftype, "severity": sev,
				"summary_text": sum, "recommended_action": rec, "analyst_feedback": fb, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"findings": out})
}

// handleAIFindingFeedback records an analyst's verdict on an AI review finding.
// Findings are private to the client side of the connection.
func (s *Server) handleAIFindingFeedback(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	findingID := chi.URLParam(r, "findingId")
	if !isValidUUID(findingID) {
		writeError(w, http.StatusBadRequest, "invalid finding id")
		return
	}
	var req struct {
		Feedback string `json:"feedback"` // accepted, edited, dismissed
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Feedback != "accepted" && req.Feedback != "edited" && req.Feedback != "dismissed" {
		writeError(w, http.StatusBadRequest, "feedback must be accepted, edited, or dismissed")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE ai_review_findings f SET analyst_feedback = $1
		FROM connections c
		WHERE f.id = $2 AND c.id = f.connection_id AND c.client_org_id = $3
	`, req.Feedback, findingID, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "finding not found")
		return
	}
	s.auditLog(r, "ai.finding_feedback", "ai_review_finding", findingID, map[string]string{"feedback": req.Feedback})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
