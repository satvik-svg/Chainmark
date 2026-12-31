package server

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
)

func (s *Server) handleListEvidenceLinks(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := r.URL.Query().Get("connection_id")
	var query string
	var args []any
	if connID != "" {
		if !isValidUUID(connID) {
			writeError(w, http.StatusBadRequest, "invalid connection_id")
			return
		}
		query = `
			SELECT cel.id, cel.control_id, cel.document_id, d.file_name, d.doc_category, d.expires_at,
			       CASE WHEN cel.connection_id IS NULL THEN 'vendor' ELSE 'client' END AS scope,
			       (cel.owner_org_id = $2) AS can_unlink, cel.created_at
			FROM control_evidence_links cel
			JOIN documents d ON d.id = cel.document_id
			JOIN connections c ON c.id = $1
			WHERE d.malware_scan_status = 'clean'
			  AND (
			    (cel.connection_id = $1 AND c.client_org_id = $2)
			    OR (c.client_org_id = $2 AND c.mode = 'network_connected' AND cel.connection_id IS NULL AND cel.owner_org_id = c.supplier_org_id)
			  )
			ORDER BY cel.created_at DESC
		`
		args = []any{connID, ac.ActiveOrgID}
	} else {
		query = `
			SELECT cel.id, cel.control_id, cel.document_id, d.file_name, d.doc_category, d.expires_at,
			       'vendor' AS scope, TRUE AS can_unlink, cel.created_at
			FROM control_evidence_links cel
			JOIN documents d ON d.id = cel.document_id
			WHERE cel.owner_org_id = $1 AND cel.connection_id IS NULL AND d.malware_scan_status = 'clean'
			ORDER BY cel.created_at DESC
		`
		args = []any{ac.ActiveOrgID}
	}

	rows, err := s.pool.Query(r.Context(), query, args...)
	if err != nil {
		writeServerError(w, err, "failed to load evidence links")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, ctrlID, docID, fileName, cat, scope string
		var exp *time.Time
		var canUnlink bool
		var ts time.Time
		if rows.Scan(&id, &ctrlID, &docID, &fileName, &cat, &exp, &scope, &canUnlink, &ts) == nil {
			item := map[string]any{
				"id": id, "control_id": ctrlID, "document_id": docID,
				"file_name": fileName, "doc_category": cat, "scope": scope,
				"can_unlink": canUnlink, "created_at": ts,
			}
			if exp != nil {
				item["expires_at"] = exp.Format("2006-01-02")
			}
			out = append(out, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"links": out})
}

func (s *Server) handleCreateEvidenceLink(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		DocumentID   string `json:"document_id"`
		ControlID    string `json:"control_id"`
		ConnectionID string `json:"connection_id"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if !isValidUUID(req.DocumentID) || !isValidUUID(req.ControlID) {
		writeError(w, http.StatusBadRequest, "valid document_id and control_id are required")
		return
	}
	if req.ConnectionID != "" && !isValidUUID(req.ConnectionID) {
		writeError(w, http.StatusBadRequest, "invalid connection_id")
		return
	}

	// Verify caller has access to the document (and owns the connection if linking on a connection)
	var docAllowed bool
	if req.ConnectionID != "" {
		_ = s.pool.QueryRow(r.Context(), `
			SELECT EXISTS(
				SELECT 1 FROM documents d
				JOIN connections c ON c.id = $3
				WHERE d.id = $1 AND d.malware_scan_status = 'clean' AND c.client_org_id = $2
				  AND (
				    d.connection_id = $3
				    OR (d.connection_id IS NULL AND d.owner_org_id = c.supplier_org_id AND c.mode = 'network_connected')
				  )
			)
		`, req.DocumentID, ac.ActiveOrgID, req.ConnectionID).Scan(&docAllowed)
	} else {
		_ = s.pool.QueryRow(r.Context(), `
			SELECT EXISTS(
				SELECT 1 FROM documents d
				WHERE d.id = $1 AND d.owner_org_id = $2 AND d.connection_id IS NULL AND d.malware_scan_status = 'clean'
			)
		`, req.DocumentID, ac.ActiveOrgID).Scan(&docAllowed)
	}
	if !docAllowed {
		writeError(w, http.StatusForbidden, "document not found or not accessible for this scope")
		return
	}

	var linkID string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO control_evidence_links (document_id, control_id, connection_id, owner_org_id, linked_by)
		VALUES ($1, $2, NULLIF($3, '')::uuid, $4, NULLIF($5, '')::uuid)
		ON CONFLICT (document_id, control_id, COALESCE(connection_id, '00000000-0000-0000-0000-000000000000'::uuid))
		DO UPDATE SET linked_by = EXCLUDED.linked_by
		RETURNING id
	`, req.DocumentID, req.ControlID, req.ConnectionID, ac.ActiveOrgID, ac.UserID).Scan(&linkID)
	if err != nil {
		writeServerError(w, err, "could not link document to control")
		return
	}
	s.auditLog(r, "evidence.linked", "control_evidence_link", linkID, map[string]string{
		"document_id": req.DocumentID, "control_id": req.ControlID, "connection_id": req.ConnectionID,
	})
	writeJSON(w, http.StatusCreated, map[string]any{"id": linkID})
}

func (s *Server) handleDeleteEvidenceLink(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid link id")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		DELETE FROM control_evidence_links WHERE id = $1 AND owner_org_id = $2
	`, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "could not unlink evidence")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "evidence link not found")
		return
	}
	s.auditLog(r, "evidence.unlinked", "control_evidence_link", id, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
