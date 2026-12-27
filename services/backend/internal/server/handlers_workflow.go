package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/integrations"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/scoring"
)

func (s *Server) handleActionCentre(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	ctx := r.Context()

	// 1. Open Remediations (Client + Supplier side)
	remRows, _ := s.pool.Query(ctx, `
		SELECT rr.id, rr.connection_id, so.name, rr.title, rr.priority, rr.status, rr.due_date,
		       CASE WHEN c.client_org_id = $1 THEN 'client' ELSE 'supplier' END AS perspective
		FROM remediation_requests rr
		JOIN connections c ON c.id = rr.connection_id
		JOIN organisations so ON so.id = c.supplier_org_id
		WHERE (c.client_org_id = $1 OR c.supplier_org_id = $1) AND rr.status NOT IN ('closed', 'verified')
		ORDER BY rr.due_date NULLS LAST, rr.created_at DESC LIMIT 30
	`, ac.ActiveOrgID)
	remediations := []map[string]any{}
	if remRows != nil {
		defer remRows.Close()
		for remRows.Next() {
			var id, cid, sname, title, prio, status, persp string
			var due *time.Time
			if remRows.Scan(&id, &cid, &sname, &title, &prio, &status, &due, &persp) == nil {
				item := map[string]any{"id": id, "connection_id": cid, "supplier_name": sname, "title": title, "priority": prio, "status": status, "perspective": persp}
				if due != nil {
					item["due_date"] = due.Format("2006-01-02")
				}
				remediations = append(remediations, item)
			}
		}
	}

	// 2. Pending Network Connection Requests for this org (Supplier inbox)
	invRows, _ := s.pool.Query(ctx, `
		SELECT c.id, co.name, c.criticality, c.invited_at
		FROM connections c JOIN organisations co ON co.id = c.client_org_id
		WHERE c.supplier_org_id = $1 AND c.mode = 'network_invited'
		ORDER BY c.invited_at DESC
	`, ac.ActiveOrgID)
	pendingRequests := []map[string]any{}
	if invRows != nil {
		defer invRows.Close()
		for invRows.Next() {
			var id, cname, crit string
			var ts *time.Time
			if invRows.Scan(&id, &cname, &crit, &ts) == nil {
				pendingRequests = append(pendingRequests, map[string]any{"connection_id": id, "client_name": cname, "criticality": crit, "invited_at": ts})
			}
		}
	}

	// 3. Active Emerging Threats awaiting supplier response (strictly org-scoped!)
	thRows, _ := s.pool.Query(ctx, `
		SELECT t.id, t.title, t.severity, t.published_at, COALESCE(r.status, 'unanswered')
		FROM emerging_threats t
		LEFT JOIN emerging_threat_responses r ON r.threat_id = t.id AND r.supplier_org_id = $1
		WHERE t.created_by_org_id IS NULL
		   OR t.created_by_org_id = $1
		   OR EXISTS (
		       SELECT 1 FROM connections c
		       WHERE c.client_org_id = t.created_by_org_id AND c.supplier_org_id = $1 AND c.mode = 'network_connected'
		   )
		   OR EXISTS (
		       SELECT 1 FROM federated_sub_entities f
		       WHERE f.parent_org_id = t.created_by_org_id AND f.child_org_id = $1
		   )
		ORDER BY t.published_at DESC LIMIT 15
	`, ac.ActiveOrgID)
	threats := []map[string]any{}
	if thRows != nil {
		defer thRows.Close()
		for thRows.Next() {
			var id, title, sev, st string
			var ts time.Time
			if thRows.Scan(&id, &title, &sev, &ts, &st) == nil {
				threats = append(threats, map[string]any{"id": id, "title": title, "severity": sev, "published_at": ts, "my_status": st})
			}
		}
	}

	// 4. Pending Merge Requests
	mrRows, _ := s.pool.Query(ctx, `
		SELECT mr.id, so.name, to2.name, mr.detection_reason
		FROM merge_requests mr
		JOIN organisations so ON so.id = mr.source_org_id
		JOIN organisations to2 ON to2.id = mr.target_org_id
		WHERE (mr.source_org_id = $1 OR mr.target_org_id = $1) AND mr.status = 'pending'
	`, ac.ActiveOrgID)
	merges := []map[string]any{}
	if mrRows != nil {
		defer mrRows.Close()
		for mrRows.Next() {
			var id, sn, tn, reason string
			if mrRows.Scan(&id, &sn, &tn, &reason) == nil {
				merges = append(merges, map[string]any{"id": id, "source_org_name": sn, "target_org_name": tn, "detection_reason": reason})
			}
		}
	}

	// 5. Expiring documents within 30 days
	docRows, _ := s.pool.Query(ctx, `
		SELECT id, file_name, expires_at FROM documents
		WHERE owner_org_id = $1 AND expires_at IS NOT NULL AND expires_at <= CURRENT_DATE + INTERVAL '30 days'
		ORDER BY expires_at LIMIT 15
	`, ac.ActiveOrgID)
	expiringDocs := []map[string]any{}
	if docRows != nil {
		defer docRows.Close()
		for docRows.Next() {
			var id, fn string
			var exp time.Time
			if docRows.Scan(&id, &fn, &exp) == nil {
				expiringDocs = append(expiringDocs, map[string]any{"id": id, "file_name": fn, "expires_at": exp.Format("2006-01-02")})
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"remediations":        remediations,
		"pending_connections": pendingRequests,
		"emerging_threats":    threats,
		"merge_requests":      merges,
		"expiring_documents":  expiringDocs,
	})
}

func (s *Server) handleCreateConnectionReview(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	if !isValidUUID(connID) {
		writeError(w, http.StatusBadRequest, "invalid connection id")
		return
	}
	var isClient bool
	_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND client_org_id = $2)`, connID, ac.ActiveOrgID).Scan(&isClient)
	if !isClient {
		writeError(w, http.StatusForbidden, "only the client organisation can review or approve a vendor")
		return
	}
	var req struct {
		Status       string `json:"status"` // reviewed, reviewed_approved, reviewed_rejected
		SummaryNotes string `json:"summary_notes"`
		ExpiresAt    string `json:"expires_at"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Status == "" {
		req.Status = "reviewed_approved"
	}
	if req.Status != "reviewed" && req.Status != "reviewed_approved" && req.Status != "reviewed_rejected" {
		writeError(w, http.StatusBadRequest, "status must be reviewed, reviewed_approved, or reviewed_rejected")
		return
	}

	report, err := scoring.EvaluateConnection(r.Context(), s.pool, connID)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}

	var openRisks int
	_ = s.pool.QueryRow(r.Context(), `SELECT count(*) FROM risks WHERE connection_id = $1 AND status = 'open'`, connID).Scan(&openRisks)

	var exp any
	if req.ExpiresAt != "" {
		exp = req.ExpiresAt
	} else {
		exp = time.Now().UTC().AddDate(1, 0, 0).Format("2006-01-02")
	}

	var id string
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO connection_reviews (connection_id, status, compliance_score, non_compliant_count, open_risks_count, expires_at, summary_notes, reviewed_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7, NULLIF($8, '')::uuid) RETURNING id
	`, connID, req.Status, report.ComplianceScore, report.NonCompliantCount, openRisks, exp, req.SummaryNotes, ac.UserID).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	// Dispatch Procurement/Slack webhook when vendor is approved or rejected!
	if req.Status == "reviewed_approved" || req.Status == "reviewed_rejected" {
		evName := "vendor.approved"
		if req.Status == "reviewed_rejected" {
			evName = "vendor.rejected"
		}
		_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskDispatchEvent, "critical", map[string]any{
			"org_id":     ac.ActiveOrgID,
			"event_type": evName,
			"data": map[string]any{
				"connection_id":    connID,
				"supplier_name":    report.SupplierName,
				"compliance_score": report.ComplianceScore,
				"status":           req.Status,
				"summary":          fmt.Sprintf("%s marked %s (score %.1f%%)", report.SupplierName, req.Status, report.ComplianceScore),
			},
		})
	}

	s.auditLog(r, "review."+req.Status, "connection", connID, map[string]any{"score": report.ComplianceScore, "notes": req.SummaryNotes})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "status": req.Status, "compliance_score": report.ComplianceScore})
}

func (s *Server) handleUpsertControlReview(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	controlID := chi.URLParam(r, "controlId")
	if !isValidUUID(connID) || !isValidUUID(controlID) {
		writeError(w, http.StatusBadRequest, "invalid connection or control id")
		return
	}
	var supplierOrgID string
	if err := s.pool.QueryRow(r.Context(), `SELECT supplier_org_id FROM connections WHERE id = $1 AND client_org_id = $2`, connID, ac.ActiveOrgID).Scan(&supplierOrgID); err != nil {
		writeError(w, http.StatusForbidden, "only the client organisation can review controls on this connection")
		return
	}
	var req struct {
		OverrideStatus string `json:"override_status"`
		ReviewStatus   string `json:"review_status"`
		Notes          string `json:"notes"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.OverrideStatus == "" {
		req.OverrideStatus = "none"
	}
	if req.OverrideStatus != "none" && req.OverrideStatus != "override_compliant" && req.OverrideStatus != "override_not_compliant" {
		writeError(w, http.StatusBadRequest, "invalid override_status")
		return
	}
	// Do not allow overriding a vendor's official submitted answer (keeps two-layer integrity)
	if req.OverrideStatus != "none" {
		var hasVendorOfficial bool
		_ = s.pool.QueryRow(r.Context(), `
			SELECT EXISTS(
				SELECT 1 FROM control_answers ca
				JOIN answer_sets a ON a.id = ca.answer_set_id
				WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND ca.control_id = $2
			)
		`, supplierOrgID, controlID).Scan(&hasVendorOfficial)
		if hasVendorOfficial {
			writeError(w, http.StatusForbidden, "vendor official answers cannot be overridden; raise a remediation or discussion instead")
			return
		}
	}
	if req.ReviewStatus == "" {
		req.ReviewStatus = "approved"
	}
	_, err := s.pool.Exec(r.Context(), `
		INSERT INTO control_reviews (connection_id, control_id, override_status, review_status, notes, reviewed_by, reviewed_at)
		VALUES ($1, $2, $3, $4, $5, NULLIF($6, '')::uuid, NOW())
		ON CONFLICT (connection_id, control_id)
		DO UPDATE SET override_status = EXCLUDED.override_status, review_status = EXCLUDED.review_status,
		              notes = EXCLUDED.notes, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = NOW()
	`, connID, controlID, req.OverrideStatus, req.ReviewStatus, req.Notes, ac.UserID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "control_review.updated", "control_review", connID+":"+controlID, req)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListDiscussions(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	if !isValidUUID(connID) {
		writeError(w, http.StatusBadRequest, "invalid connection id")
		return
	}
	var allowed bool
	_ = s.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND (client_org_id = $2 OR (supplier_org_id = $2 AND mode = 'network_connected')))
	`, connID, ac.ActiveOrgID).Scan(&allowed)
	if !allowed {
		writeError(w, http.StatusForbidden, "discussion access denied")
