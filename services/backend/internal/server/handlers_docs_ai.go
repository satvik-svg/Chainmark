package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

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
			   OR (d.connection_id IS NULL AND d.owner_org_id = c.supplier_org_id AND c.mode = 'network_connected')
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
