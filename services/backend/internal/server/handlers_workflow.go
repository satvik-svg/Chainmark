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
		return
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT m.id, d.control_id, COALESCE(u.full_name, 'System'), o.name, m.body, m.created_at
		FROM discussion_messages m
		JOIN discussions d ON d.id = m.discussion_id
		JOIN organisations o ON o.id = m.sender_org_id
		LEFT JOIN users u ON u.id = m.sender_user_id
		WHERE d.connection_id = $1
		ORDER BY m.created_at ASC
	`, connID)
	if err != nil {
		writeServerError(w, err, "failed to load discussions")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, sender, orgName, body string
		var cid *string
		var ts time.Time
		if rows.Scan(&id, &cid, &sender, &orgName, &body, &ts) == nil {
			out = append(out, map[string]any{"id": id, "control_id": cid, "sender_name": sender, "org_name": orgName, "body": body, "created_at": ts})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": out})
}

func (s *Server) handlePostDiscussionMessage(w http.ResponseWriter, r *http.Request) {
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
		writeError(w, http.StatusForbidden, "cannot post to this discussion")
		return
	}
	var req struct {
		ControlID string `json:"control_id"`
		Body      string `json:"body"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Body) == "" {
		writeError(w, http.StatusBadRequest, "body is required")
		return
	}
	var discID string
	err := s.pool.QueryRow(r.Context(), `
		SELECT id FROM discussions WHERE connection_id = $1 AND COALESCE(control_id::text, '') = $2 LIMIT 1
	`, connID, req.ControlID).Scan(&discID)
	if err != nil {
		err = s.pool.QueryRow(r.Context(), `
			INSERT INTO discussions (connection_id, control_id) VALUES ($1, NULLIF($2, '')::uuid) RETURNING id
		`, connID, req.ControlID).Scan(&discID)
		if err != nil {
			writeServerError(w, err, "request failed; please try again")
			return
		}
	}
	var msgID string
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO discussion_messages (discussion_id, sender_user_id, sender_org_id, body)
		VALUES ($1, NULLIF($2, '')::uuid, $3, $4) RETURNING id
	`, discID, ac.UserID, ac.ActiveOrgID, req.Body).Scan(&msgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": msgID, "discussion_id": discID})
}

func (s *Server) handleListRemediations(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := r.URL.Query().Get("connection_id")
	rows, err := s.pool.Query(r.Context(), `
		SELECT rr.id, rr.connection_id, so.name, rr.control_id, COALESCE(ctrl.code, ''), rr.title, rr.description,
		       rr.priority, rr.due_date, rr.status, COALESCE(rr.jira_issue_key, ''), rr.created_at
		FROM remediation_requests rr
		JOIN connections c ON c.id = rr.connection_id
		JOIN organisations so ON so.id = c.supplier_org_id
		LEFT JOIN controls ctrl ON ctrl.id = rr.control_id
		WHERE (c.client_org_id = $1 OR c.supplier_org_id = $1)
		  AND ($2 = '' OR rr.connection_id::text = $2)
		ORDER BY rr.created_at DESC
	`, ac.ActiveOrgID, connID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, cid, sname, ccode, title, desc, prio, st, jira string
		var ctrlID *string
		var due *time.Time
		var ts time.Time
		if rows.Scan(&id, &cid, &sname, &ctrlID, &ccode, &title, &desc, &prio, &due, &st, &jira, &ts) == nil {
			item := map[string]any{
				"id": id, "connection_id": cid, "supplier_name": sname, "control_id": ctrlID, "control_code": ccode,
				"title": title, "description": desc, "priority": prio, "status": st, "jira_issue_key": jira, "created_at": ts,
			}
			if due != nil {
				item["due_date"] = due.Format("2006-01-02")
			}
			out = append(out, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"remediations": out})
}

func (s *Server) handleCreateRemediation(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		ConnectionID string `json:"connection_id"`
		ControlID    string `json:"control_id"`
		Title        string `json:"title"`
		Description  string `json:"description"`
		Priority     string `json:"priority"`
		DueDate      string `json:"due_date"`
	}
	if err := decodeJSON(r, &req); err != nil || !isValidUUID(req.ConnectionID) || strings.TrimSpace(req.Title) == "" || len(req.Title) > 160 {
		writeError(w, http.StatusBadRequest, "valid connection_id and title (1-160 chars) are required")
		return
	}
	var isClient bool
	_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND client_org_id = $2)`, req.ConnectionID, ac.ActiveOrgID).Scan(&isClient)
	if !isClient {
		writeError(w, http.StatusForbidden, "only the client organisation can assign remediations")
		return
	}
	if req.Priority == "" {
		req.Priority = "high"
	}
	if req.Priority != "critical" && req.Priority != "high" && req.Priority != "medium" && req.Priority != "low" {
		writeError(w, http.StatusBadRequest, "priority must be critical, high, medium, or low")
		return
	}
	var due any
	if strings.TrimSpace(req.DueDate) != "" {
		if _, err := time.Parse("2006-01-02", strings.TrimSpace(req.DueDate)); err != nil {
			writeError(w, http.StatusBadRequest, "due_date must be a valid YYYY-MM-DD date")
			return
		}
		due = strings.TrimSpace(req.DueDate)
	}
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO remediation_requests (connection_id, control_id, title, description, priority, due_date, created_by)
		VALUES ($1, NULLIF($2, '')::uuid, $3, $4, $5, $6, NULLIF($7, '')::uuid) RETURNING id
	`, req.ConnectionID, req.ControlID, req.Title, req.Description, req.Priority, due, ac.UserID).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "remediation.created", "remediation", id, req)
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "status": "open"})
}

func (s *Server) handleUpdateRemediationStatus(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid remediation id")
		return
	}
	var req struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &req); err != nil || req.Status == "" {
		writeError(w, http.StatusBadRequest, "status is required")
		return
	}
	valid := map[string]bool{"open": true, "in_progress": true, "submitted": true, "verified": true, "closed": true, "rejected": true}
	if !valid[req.Status] {
		writeError(w, http.StatusBadRequest, "invalid remediation status")
		return
	}
	var clientOrgID, supplierOrgID, currentStatus string
	err := s.pool.QueryRow(r.Context(), `
		SELECT c.client_org_id, c.supplier_org_id, rr.status
		FROM remediation_requests rr JOIN connections c ON c.id = rr.connection_id
		WHERE rr.id = $1
	`, id).Scan(&clientOrgID, &supplierOrgID, &currentStatus)
	if err != nil {
		writeError(w, http.StatusNotFound, "remediation not found")
		return
	}
	if ac.ActiveOrgID != clientOrgID && ac.ActiveOrgID != supplierOrgID {
		writeError(w, http.StatusForbidden, "not authorized to update this remediation")
		return
	}
	if ac.ActiveOrgID == supplierOrgID && ac.ActiveOrgID != clientOrgID && (req.Status == "verified" || req.Status == "closed") {
		writeError(w, http.StatusForbidden, "only the client can verify or close a remediation; submit it for review instead")
		return
	}
	if req.Status == "verified" && currentStatus != "submitted" {
		writeError(w, http.StatusBadRequest, "remediation must be submitted by the vendor before it can be verified as fixed")
		return
	}
	_, err = s.pool.Exec(r.Context(), `UPDATE remediation_requests SET status = $1, updated_at = NOW() WHERE id = $2`, req.Status, id)
	if err != nil {
		writeServerError(w, err, "failed to update remediation")
		return
	}
	s.auditLog(r, "remediation.status_changed", "remediation", id, req)
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": req.Status})
}

func (s *Server) handlePushRemediationToJira(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var title, desc string
	if err := s.pool.QueryRow(r.Context(), `SELECT title, description FROM remediation_requests WHERE id = $1`, id).Scan(&title, &desc); err != nil {
		writeError(w, http.StatusNotFound, "remediation not found")
		return
	}
	key, err := integrations.CreateJiraIssue(r.Context(), s.cfg, s.pool, ac.ActiveOrgID, title, desc)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_, _ = s.pool.Exec(r.Context(), `UPDATE remediation_requests SET jira_issue_key = $1, updated_at = NOW() WHERE id = $2`, key, id)
	s.auditLog(r, "remediation.pushed_to_jira", "remediation", id, map[string]string{"jira_issue_key": key})
	writeJSON(w, http.StatusOK, map[string]any{"jira_issue_key": key})
}

func (s *Server) handleListRisks(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT rk.id, rk.risk_number, rk.connection_id, COALESCE(so.name, 'General'), rk.name, rk.description,
		       rk.risk_type, rk.status, rk.likelihood, rk.impact, rk.risk_score, COALESCE(u.full_name, ''),
		       COALESCE(rk.jira_issue_key, ''), rk.opened_at, rk.closed_at
		FROM risks rk
		LEFT JOIN connections c ON c.id = rk.connection_id
		LEFT JOIN organisations so ON so.id = c.supplier_org_id
		LEFT JOIN users u ON u.id = rk.owner_user_id
		WHERE rk.client_org_id = $1
		ORDER BY rk.risk_score DESC, rk.opened_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, target, name, desc, rtype, st, owner, jira string
		var num, lik, imp, score int
		var connID *string
		var opened time.Time
		var closed *time.Time
		if rows.Scan(&id, &num, &connID, &target, &name, &desc, &rtype, &st, &lik, &imp, &score, &owner, &jira, &opened, &closed) == nil {
			out = append(out, map[string]any{
				"id": id, "risk_number": num, "connection_id": connID, "target_org_name": target,
				"name": name, "description": desc, "risk_type": rtype, "status": st,
				"likelihood": lik, "impact": imp, "risk_score": score, "owner_name": owner,
				"jira_issue_key": jira, "opened_at": opened, "closed_at": closed,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"risks": out})
}

func (s *Server) handleCreateRisk(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		ConnectionID string `json:"connection_id"`
		Name         string `json:"name"`
		Description  string `json:"description"`
		RiskType     string `json:"risk_type"`
		Likelihood   int    `json:"likelihood"`
		Impact       int    `json:"impact"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}
	if req.RiskType == "" {
		req.RiskType = "Cybersecurity"
	}
	if req.Likelihood == 0 {
		req.Likelihood = 3
	}
	if req.Impact == 0 {
		req.Impact = 3
	}
	if req.Likelihood < 1 || req.Likelihood > 5 || req.Impact < 1 || req.Impact > 5 {
		writeError(w, http.StatusBadRequest, "likelihood and impact must be between 1 and 5")
		return
	}
