package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/integrations"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/scoring"
)

func (s *Server) handleActionCentre(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	ctx := r.Context()

	// Sent together, so the list costs one database round trip, not seven.
	// The results are read below in the order the queries are queued here.
	batch := &pgx.Batch{}

	// 1. Open Remediations (Client + Supplier side)
	batch.Queue(`
		SELECT rr.id, rr.connection_id, CASE WHEN c.client_org_id=$1 THEN so.name ELSE client.name END, rr.title, rr.priority, rr.status, rr.due_date,
		       CASE WHEN c.client_org_id = $1 THEN 'client' ELSE 'supplier' END AS perspective
		FROM remediation_requests rr
		JOIN connections c ON c.id = rr.connection_id
		JOIN organisations so ON so.id = c.supplier_org_id
		JOIN organisations client ON client.id = c.client_org_id
		WHERE (c.client_org_id = $1 OR c.supplier_org_id = $1) AND rr.status NOT IN ('closed', 'verified')
		ORDER BY rr.due_date NULLS LAST, rr.created_at DESC LIMIT 200
	`, ac.ActiveOrgID)

	// 2. Pending Network Connection Requests for this org (Supplier inbox)
	batch.Queue(`
		SELECT c.id, co.name, c.criticality, c.invited_at
		FROM connections c JOIN organisations co ON co.id = c.client_org_id
		WHERE c.supplier_org_id = $1 AND c.mode = 'network_invited'
		ORDER BY c.invited_at DESC
	`, ac.ActiveOrgID)

	// 3. Emerging threats this org can see (strictly org-scoped!), its own answer,
	// and for threats it published, how many of its targeted vendors have not answered.
	batch.Queue(`
		SELECT t.id, t.title, t.severity, t.published_at, COALESCE(r.status, 'unanswered'),
		       COALESCE(t.created_by_org_id = $1, FALSE),
		       CASE WHEN t.created_by_org_id = $1 THEN (
		           SELECT count(DISTINCT c.supplier_org_id) FROM connections c
		           WHERE c.client_org_id = $1 AND c.mode = 'network_connected'
		             AND (
		                 (t.target_supplier_ids IS NOT NULL AND c.supplier_org_id = ANY(t.target_supplier_ids))
		                 OR (t.target_supplier_ids IS NULL AND COALESCE(c.approved_at, c.created_at) <= t.published_at)
		             )
		             AND NOT EXISTS (SELECT 1 FROM emerging_threat_responses r2
		                             WHERE r2.threat_id = t.id AND r2.supplier_org_id = c.supplier_org_id)
		       ) ELSE 0 END
		FROM emerging_threats t
		LEFT JOIN emerging_threat_responses r ON r.threat_id = t.id AND r.supplier_org_id = $1
		WHERE t.created_by_org_id IS NULL
		   OR t.created_by_org_id = $1
		   OR EXISTS (
		       SELECT 1 FROM connections c
		       WHERE c.client_org_id = t.created_by_org_id AND c.supplier_org_id = $1 AND c.mode = 'network_connected'
		         AND (
		             (t.target_supplier_ids IS NOT NULL AND $1 = ANY(t.target_supplier_ids))
		             OR (t.target_supplier_ids IS NULL AND COALESCE(c.approved_at, c.created_at) <= t.published_at)
		         )
		   )
		   OR EXISTS (
		       SELECT 1 FROM federated_sub_entities f
		       WHERE f.parent_org_id = t.created_by_org_id AND f.child_org_id = $1
		   )
		ORDER BY t.published_at DESC LIMIT 15
	`, ac.ActiveOrgID)

	// 4. Pending Merge Requests
	batch.Queue(`
		SELECT mr.id, so.name, to2.name, mr.detection_reason,
		       COALESCE(mr.requesting_org_id::text, ''), mr.source_org_id, mr.target_org_id
		FROM merge_requests mr
		JOIN organisations so ON so.id = mr.source_org_id
		JOIN organisations to2 ON to2.id = mr.target_org_id
		WHERE (mr.source_org_id = $1 OR mr.target_org_id = $1) AND mr.status = 'pending'
	`, ac.ActiveOrgID)

	// 5. Expiring documents within 30 days. One that was replaced is done: a later
	// file with the same name, or a later certificate of a kind you hold once.
	batch.Queue(`
		SELECT d.id, d.file_name, d.expires_at, COALESCE(d.connection_id::text, '') FROM documents d
		WHERE d.owner_org_id = $1 AND d.expires_at IS NOT NULL AND d.expires_at <= CURRENT_DATE + INTERVAL '30 days'
		  AND NOT EXISTS (
		      SELECT 1 FROM documents n
		      WHERE n.owner_org_id = d.owner_org_id AND n.connection_id IS NOT DISTINCT FROM d.connection_id
		        AND n.created_at > d.created_at AND n.expires_at > CURRENT_DATE + INTERVAL '30 days'
		        AND (n.file_name = d.file_name
		             OR n.doc_category = d.doc_category AND d.doc_category IN ('soc2', 'iso27001', 'pentest', 'insurance'))
		  )
		ORDER BY d.expires_at LIMIT 15
	`, ac.ActiveOrgID)

	// 6. Buyer questions and access requests this org has not answered
	batch.Queue(`
		SELECT e.id, o.name, e.kind, e.created_at
		FROM directory_enquiries e JOIN organisations o ON o.id = e.buyer_id
		WHERE e.supplier_id = $1 AND e.status = 'pending'
		ORDER BY e.created_at DESC LIMIT 30
	`, ac.ActiveOrgID)

	// 7. Members of its communities that ask for a review this org has finished
	batch.Queue(`
		SELECT g.id, ro.name, so.name, g.created_at
		FROM review_sharing_grants g
		JOIN organisations ro ON ro.id = g.recipient_client_org_id
		JOIN organisations so ON so.id = g.supplier_org_id
		WHERE g.owner_client_org_id = $1 AND g.status = 'requested' AND `+ownerHasReview+` AND `+inSameCommunity+`
		ORDER BY g.created_at DESC LIMIT 30
	`, ac.ActiveOrgID)

	results := s.pool.SendBatch(ctx, batch)
	defer results.Close()
	var failed error
	// read passes every row of the next result to scan.
	read := func(scan func(rows pgx.Rows) error) {
		if failed != nil {
			return
		}
		rows, err := results.Query()
		if err != nil {
			failed = err
			return
		}
		defer rows.Close()
		for rows.Next() {
			if err := scan(rows); err != nil {
				failed = err
				return
			}
		}
		failed = rows.Err()
	}

	remediations := []map[string]any{}
	read(func(rows pgx.Rows) error {
		var id, cid, sname, title, prio, status, persp string
		var due *time.Time
		if err := rows.Scan(&id, &cid, &sname, &title, &prio, &status, &due, &persp); err != nil {
			return err
		}
		item := map[string]any{"id": id, "connection_id": cid, "supplier_name": sname, "title": title, "priority": prio, "status": status, "perspective": persp}
		if due != nil {
			item["due_date"] = due.Format("2006-01-02")
		}
		remediations = append(remediations, item)
		return nil
	})

	pendingRequests := []map[string]any{}
	read(func(rows pgx.Rows) error {
		var id, cname, crit string
		var ts *time.Time
		if err := rows.Scan(&id, &cname, &crit, &ts); err != nil {
			return err
		}
		pendingRequests = append(pendingRequests, map[string]any{"connection_id": id, "client_name": cname, "criticality": crit, "invited_at": ts})
		return nil
	})

	threats := []map[string]any{}
	read(func(rows pgx.Rows) error {
		var id, title, sev, st string
		var ts time.Time
		var isPublisher bool
		var waiting int
		if err := rows.Scan(&id, &title, &sev, &ts, &st, &isPublisher, &waiting); err != nil {
			return err
		}
		threats = append(threats, map[string]any{
			"id": id, "title": title, "severity": sev, "published_at": ts, "my_status": st,
			"is_publisher": isPublisher, "waiting_vendors": waiting,
		})
		return nil
	})

	merges := []map[string]any{}
	read(func(rows pgx.Rows) error {
		var id, sn, tn, reason, rid, sid, tid string
		if err := rows.Scan(&id, &sn, &tn, &reason, &rid, &sid, &tid); err != nil {
			return err
		}
		merges = append(merges, map[string]any{
			"id": id, "source_org_name": sn, "target_org_name": tn, "detection_reason": reason,
			"can_approve": rid != "" && mergeApproverOrg(rid, sid, tid) == ac.ActiveOrgID && isAdminRole(ac.OrgRole),
		})
		return nil
	})

	expiringDocs := []map[string]any{}
	read(func(rows pgx.Rows) error {
		var id, fn, cid string
		var exp time.Time
		if err := rows.Scan(&id, &fn, &exp, &cid); err != nil {
			return err
		}
		expiringDocs = append(expiringDocs, map[string]any{"id": id, "file_name": fn, "expires_at": exp.Format("2006-01-02"), "connection_id": cid})
		return nil
	})

	enquiries := []map[string]any{}
	read(func(rows pgx.Rows) error {
		var id, company, kind string
		var ts time.Time
		if err := rows.Scan(&id, &company, &kind, &ts); err != nil {
			return err
		}
		enquiries = append(enquiries, map[string]any{"id": id, "company": company, "kind": kind, "created_at": ts})
		return nil
	})

	reviewRequests := []map[string]any{}
	read(func(rows pgx.Rows) error {
		var id, company, vendor string
		var ts time.Time
		if err := rows.Scan(&id, &company, &vendor, &ts); err != nil {
			return err
		}
		reviewRequests = append(reviewRequests, map[string]any{"id": id, "company": company, "supplier_name": vendor, "created_at": ts})
		return nil
	})

	// A missing list must not look like an empty one.
	if failed != nil {
		writeServerError(w, failed, "your to-do list is temporarily unavailable")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"remediations":        remediations,
		"pending_connections": pendingRequests,
		"emerging_threats":    threats,
		"merge_requests":      merges,
		"expiring_documents":  expiringDocs,
		"pending_enquiries":   enquiries,
		"review_requests":     reviewRequests,
	})
}

func (s *Server) handleListConnectionReviews(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	if !isValidUUID(connID) {
		writeError(w, http.StatusBadRequest, "invalid connection id")
		return
	}
	var allowed bool
	_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND (client_org_id = $2 OR supplier_org_id = $2))`, connID, ac.ActiveOrgID).Scan(&allowed)
	if !allowed {
		writeError(w, http.StatusForbidden, "access denied")
		return
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT cr.id, cr.status, cr.compliance_score, cr.non_compliant_count, cr.open_risks_count,
		       cr.expires_at, cr.summary_notes, COALESCE(u.full_name, u.email, 'Security analyst'), cr.created_at
		FROM connection_reviews cr
		LEFT JOIN users u ON u.id = cr.reviewed_by
		WHERE cr.connection_id = $1
		ORDER BY cr.created_at DESC
		LIMIT 25
	`, connID)
	if err != nil {
		writeServerError(w, err, "failed to load reviews")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, status, notes, reviewer string
		var score float64
		var nc, risks int
		var exp *time.Time
		var ts time.Time
		if rows.Scan(&id, &status, &score, &nc, &risks, &exp, &notes, &reviewer, &ts) == nil {
			item := map[string]any{
				"id": id, "status": status, "compliance_score": score,
				"non_compliant_count": nc, "open_risks_count": risks,
				"summary_notes": notes, "reviewer": reviewer, "created_at": ts,
			}
			if exp != nil {
				item["expires_at"] = exp.Format("2006-01-02")
			}
			out = append(out, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"reviews": out})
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
		Status       string `json:"status"` // in_review, reviewed, reviewed_approved, reviewed_rejected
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
	if req.Status != "in_review" && req.Status != "reviewed" && req.Status != "reviewed_approved" && req.Status != "reviewed_rejected" {
		writeError(w, http.StatusBadRequest, "status must be in_review, reviewed, reviewed_approved, or reviewed_rejected")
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
	if req.ExpiresAt != "" {
		_, _ = s.pool.Exec(r.Context(), `UPDATE connections SET next_review_due_at = $1::date::timestamptz, updated_at = NOW() WHERE id = $2`, req.ExpiresAt, connID)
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

func (s *Server) handleUndoLatestConnectionReview(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	if !isValidUUID(connID) {
		writeError(w, http.StatusBadRequest, "Invalid connection id.")
		return
	}
	var owned bool
	if err := s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND client_org_id = $2)`, connID, ac.ActiveOrgID).Scan(&owned); err != nil || !owned {
		writeError(w, http.StatusNotFound, "Connection not found.")
		return
	}
	var latestID, latestStatus string
	err := s.pool.QueryRow(r.Context(), `
		SELECT id, status FROM connection_reviews
		WHERE connection_id = $1
		ORDER BY created_at DESC
		LIMIT 1
	`, connID).Scan(&latestID, &latestStatus)
	if err != nil {
		writeError(w, http.StatusNotFound, "No review to undo.")
		return
	}
	if latestStatus != "reviewed_rejected" {
		writeError(w, http.StatusBadRequest, "Only a rejection can be undone.")
		return
	}
	if _, err := s.pool.Exec(r.Context(), `DELETE FROM connection_reviews WHERE id = $1`, latestID); err != nil {
		writeServerError(w, err, "Could not undo rejection.")
		return
	}
	s.auditLog(r, "review.rejection_undone", "connection", connID, map[string]any{"undone_review_id": latestID})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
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
		err := s.pool.QueryRow(r.Context(), `
			SELECT EXISTS(
				SELECT 1 FROM control_answers ca
				JOIN answer_sets a ON a.id = ca.answer_set_id
				WHERE EXISTS(SELECT 1 FROM connections WHERE id=$3 AND mode='network_connected') AND a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND ca.control_id = $2
			)
		`, supplierOrgID, controlID, connID).Scan(&hasVendorOfficial)
		if err != nil || hasVendorOfficial {
			writeError(w, http.StatusForbidden, "vendor official answers cannot be overridden; raise a remediation or discussion instead")
			return
		}
	}
	if req.ReviewStatus == "" {
		req.ReviewStatus = "approved"
	}
	req.OverrideStatus = strings.TrimPrefix(req.OverrideStatus, "override_")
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
	// Notify the counterparty org via Slack/webhooks when a message is posted
	var clientOrgID, supplierOrgID, senderOrgName string
	if s.pool.QueryRow(r.Context(), `
		SELECT c.client_org_id, c.supplier_org_id, COALESCE((SELECT name FROM organisations WHERE id = $2), 'Partner')
		FROM connections c WHERE c.id = $1
	`, connID, ac.ActiveOrgID).Scan(&clientOrgID, &supplierOrgID, &senderOrgName) == nil {
		recipientOrg := clientOrgID
		if ac.ActiveOrgID == clientOrgID {
			recipientOrg = supplierOrgID
		}
		if recipientOrg != "" && recipientOrg != ac.ActiveOrgID {
			preview := strings.TrimSpace(req.Body)
			if len(preview) > 120 {
				preview = preview[:120] + "…"
			}
			_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskDispatchEvent, "default", map[string]any{
				"org_id":     recipientOrg,
				"event_type": "discussion.replied",
				"data": map[string]any{
					"connection_id": connID,
					"message_id":    msgID,
					"summary":       fmt.Sprintf("%s replied in discussion: %s", senderOrgName, preview),
				},
			})
		}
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
	var clientOrgID, supplierOrgID, currentStatus, connMode string
	err := s.pool.QueryRow(r.Context(), `
		SELECT c.client_org_id, c.supplier_org_id, rr.status, c.mode
		FROM remediation_requests rr JOIN connections c ON c.id = rr.connection_id
		WHERE rr.id = $1
	`, id).Scan(&clientOrgID, &supplierOrgID, &currentStatus, &connMode)
	if err != nil {
		writeError(w, http.StatusNotFound, "remediation not found")
		return
	}
	if ac.ActiveOrgID != clientOrgID && ac.ActiveOrgID != supplierOrgID {
		writeError(w, http.StatusForbidden, "not authorized to update this remediation")
		return
	}
	if connMode != "private_only" {
		if (ac.ActiveOrgID == supplierOrgID && !(req.Status == "in_progress" && (currentStatus == "open" || currentStatus == "rejected") || req.Status == "submitted" && currentStatus == "in_progress")) || (ac.ActiveOrgID == clientOrgID && !(req.Status == "verified" || req.Status == "closed" && currentStatus == "verified" || req.Status == "rejected" && currentStatus == "submitted")) {
			writeError(w, http.StatusForbidden, "invalid remediation transition for your organisation")
			return
		}
		if req.Status == "verified" && currentStatus != "submitted" {
			writeError(w, http.StatusBadRequest, "remediation must be submitted by the vendor before it can be verified as fixed")
			return
		}
	} else if ac.ActiveOrgID != clientOrgID {
		writeError(w, http.StatusForbidden, "only the owning client can update private vendor remediations")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `UPDATE remediation_requests SET status = $1, updated_at = NOW() WHERE id = $2 AND status=$3`, req.Status, id, currentStatus)
	if err == nil && tag.RowsAffected() == 0 {
		writeError(w, 409, "status changed, refresh and try again")
		return
	}
	if err != nil {
		writeServerError(w, err, "failed to update remediation")
		return
	}
	s.auditLog(r, "remediation.status_changed", "remediation", id, req)
	if req.Status == "submitted" || req.Status == "verified" {
		var title string
		_ = s.pool.QueryRow(r.Context(), `SELECT title FROM remediation_requests WHERE id = $1`, id).Scan(&title)
		notifyOrg := clientOrgID
		summary := fmt.Sprintf("Vendor submitted fix for verification: %s", title)
		if req.Status == "verified" {
			notifyOrg = supplierOrgID
			summary = fmt.Sprintf("Client verified remediation fix: %s", title)
		}
		_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskDispatchEvent, "default", map[string]any{
			"org_id":     notifyOrg,
			"event_type": "remediation." + req.Status,
			"data":       map[string]any{"remediation_id": id, "status": req.Status, "summary": summary},
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": req.Status})
}

func (s *Server) handlePushRemediationToJira(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid remediation id")
		return
	}
	// Only the client that raised the remediation may push it into its Jira.
	var title, desc, existingKey, supplierName, priority, dueDate string
	if err := s.pool.QueryRow(r.Context(), `
		SELECT rr.title, rr.description, COALESCE(rr.jira_issue_key, ''), so.name, rr.priority, COALESCE(rr.due_date::text, '')
		FROM remediation_requests rr
		JOIN connections c ON c.id = rr.connection_id
		JOIN organisations so ON so.id = c.supplier_org_id
		WHERE rr.id = $1 AND c.client_org_id = $2
	`, id, ac.ActiveOrgID).Scan(&title, &desc, &existingKey, &supplierName, &priority, &dueDate); err != nil {
		writeError(w, http.StatusNotFound, "remediation not found")
		return
	}
	if existingKey != "" {
		writeJSON(w, http.StatusOK, map[string]any{"jira_issue_key": existingKey, "already_linked": true})
		return
	}
	richDesc := fmt.Sprintf("Vendor: %s\nPriority: %s\nDue date: %s\nLink: %s/dashboard\n\n%s", supplierName, priority, dueDate, s.cfg.AppURL, desc)
	key, err := integrations.CreateJiraIssue(r.Context(), s.cfg, s.pool, ac.ActiveOrgID, title, richDesc)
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
	submission := r.Header.Get("Idempotency-Key")
	if submission != "" && !isValidUUID(submission) {
		writeError(w, 400, "Invalid submission identifier")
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
	if req.ConnectionID != "" && !isValidUUID(req.ConnectionID) {
		writeError(w, http.StatusBadRequest, "invalid connection_id")
		return
	}
	if req.ConnectionID != "" {
		var own bool
		_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND client_org_id = $2)`, req.ConnectionID, ac.ActiveOrgID).Scan(&own)
		if !own {
			writeError(w, http.StatusNotFound, "connection not found")
			return
		}
	}
	if len(req.Name) > 200 || len(req.Description) > 5000 || len(req.RiskType) > 60 {
		writeError(w, http.StatusBadRequest, "name (<=200), description (<=5000) or risk_type (<=60) is too long")
		return
	}
	var id string
	var score int
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO risks (client_org_id, connection_id, risk_number, name, description, risk_type, likelihood, impact, owner_user_id, opened_by, submission_id)
		VALUES ($1, NULLIF($2, '')::uuid, COALESCE((SELECT MAX(risk_number) FROM risks WHERE client_org_id = $1), 0) + 1, $3, $4, $5, $6, $7, NULLIF($8, '')::uuid, NULLIF($8, '')::uuid, NULLIF($9, '')::uuid)
		ON CONFLICT(client_org_id,opened_by,submission_id) DO NOTHING
		RETURNING id, risk_score
	`, ac.ActiveOrgID, req.ConnectionID, req.Name, req.Description, req.RiskType, req.Likelihood, req.Impact, ac.UserID, submission).Scan(&id, &score)
	if errors.Is(err, pgx.ErrNoRows) && submission != "" {
		err = s.pool.QueryRow(r.Context(), `SELECT id,risk_score FROM risks WHERE client_org_id=$1 AND opened_by=$2 AND submission_id=$3`, ac.ActiveOrgID, ac.UserID, submission).Scan(&id, &score)
		if err == nil {
			writeJSON(w, 200, map[string]any{"id": id, "risk_score": score})
			return
		}
	}
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskDispatchEvent, "critical", map[string]any{
		"org_id":     ac.ActiveOrgID,
		"event_type": "risk.opened",
		"data": map[string]any{
			"risk_id": id, "name": req.Name, "risk_score": score,
			"summary": fmt.Sprintf("Risk opened: %s (score %d/25)", req.Name, score),
		},
	})
	s.auditLog(r, "risk.created", "risk", id, map[string]any{"name": req.Name, "score": score})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "risk_score": score})
}

func (s *Server) handleUpdateRisk(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid risk id")
		return
	}
	var req struct {
		Status     *string `json:"status"`
		Likelihood *int    `json:"likelihood"`
		Impact     *int    `json:"impact"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Status != nil {
		st := *req.Status
		if st != "open" && st != "mitigated" && st != "accepted" && st != "closed" {
			writeError(w, http.StatusBadRequest, "status must be open, mitigated, accepted, or closed")
			return
		}
	}
	if (req.Likelihood != nil && (*req.Likelihood < 1 || *req.Likelihood > 5)) || (req.Impact != nil && (*req.Impact < 1 || *req.Impact > 5)) {
		writeError(w, http.StatusBadRequest, "likelihood and impact must be between 1 and 5")
		return
	}
	_, err := s.pool.Exec(r.Context(), `
		UPDATE risks SET
			status = COALESCE($1, status),
			likelihood = COALESCE($2, likelihood),
			impact = COALESCE($3, impact),
			closed_at = CASE WHEN $1 = 'closed' THEN NOW() ELSE closed_at END,
			closed_by = CASE WHEN $1 = 'closed' THEN NULLIF($4, '')::uuid ELSE closed_by END,
			updated_at = NOW()
		WHERE id = $5 AND client_org_id = $6
	`, req.Status, req.Likelihood, req.Impact, ac.UserID, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "risk.updated", "risk", id, req)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleGetRiskMatrixConfig(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var likRaw, impRaw []byte
	var auto, mand bool
	err := s.pool.QueryRow(r.Context(), `
		SELECT likelihood_levels_json, impact_levels_json, auto_score, mandatory_scoring
		FROM risk_matrix_configs WHERE org_id = $1
	`, ac.ActiveOrgID).Scan(&likRaw, &impRaw, &auto, &mand)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"likelihood_levels": []string{"Rare", "Unlikely", "Possible", "Likely", "Almost Certain"},
			"impact_levels":     []string{"Negligible", "Minor", "Moderate", "Major", "Severe"},
			"auto_score":        true,
			"mandatory_scoring": true,
		})
		return
	}
	var lik, imp []string
	_ = json.Unmarshal(likRaw, &lik)
	_ = json.Unmarshal(impRaw, &imp)
	writeJSON(w, http.StatusOK, map[string]any{
		"likelihood_levels": lik, "impact_levels": imp, "auto_score": auto, "mandatory_scoring": mand,
	})
}

func (s *Server) handleUpdateRiskMatrixConfig(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		LikelihoodLevels []string `json:"likelihood_levels"`
		ImpactLevels     []string `json:"impact_levels"`
		AutoScore        bool     `json:"auto_score"`
		MandatoryScoring bool     `json:"mandatory_scoring"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	lb, _ := json.Marshal(req.LikelihoodLevels)
	ib, _ := json.Marshal(req.ImpactLevels)
	_, err := s.pool.Exec(r.Context(), `
		INSERT INTO risk_matrix_configs (org_id, likelihood_levels_json, impact_levels_json, auto_score, mandatory_scoring, updated_at)
		VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, NOW())
		ON CONFLICT (org_id) DO UPDATE SET likelihood_levels_json = EXCLUDED.likelihood_levels_json, impact_levels_json = EXCLUDED.impact_levels_json, auto_score = EXCLUDED.auto_score, mandatory_scoring = EXCLUDED.mandatory_scoring, updated_at = NOW()
	`, ac.ActiveOrgID, string(lb), string(ib), req.AutoScore, req.MandatoryScoring)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// Public "Boss Approval" Link (Executive Risk Sign-off without requiring a Chainmark login)
func (s *Server) handleCreateBusinessApproval(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	var req struct {
		ApproverName  string `json:"approver_name"`
		ApproverEmail string `json:"approver_email"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.ApproverName) == "" || !isValidEmail(req.ApproverEmail) {
		writeError(w, http.StatusBadRequest, "approver_name and valid approver_email are required")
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
	var openRisks int
	_ = s.pool.QueryRow(r.Context(), `SELECT count(*) FROM risks WHERE connection_id = $1 AND status = 'open'`, connID).Scan(&openRisks)

	snapshot := map[string]any{
		"supplier_name":       report.SupplierName,
		"policy_name":         report.PolicyName,
		"compliance_score":    report.ComplianceScore,
		"non_compliant_count": report.NonCompliantCount,
		"contradiction_count": report.ContradictionCount,
		"open_risks_count":    openRisks,
	}
	snapBytes, _ := json.Marshal(snapshot)

	rawToken, _ := crypto.RandomToken(32)
	tokenHash := crypto.SHA256Hex(rawToken)
	expires := time.Now().UTC().Add(14 * 24 * time.Hour)

	var id string
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO business_approval_requests (connection_id, token_hash, approver_name, approver_email, context_snapshot_json, expires_at, created_by)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6, NULLIF($7, '')::uuid) RETURNING id
	`, connID, tokenHash, req.ApproverName, req.ApproverEmail, string(snapBytes), expires, ac.UserID).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	publicPath := fmt.Sprintf("/p/approval/%s", rawToken)
	_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskSendEmail, "critical", integrations.EmailPayload{
		To:      req.ApproverEmail,
		Subject: fmt.Sprintf("[Executive Sign-Off Requested] Vendor: %s", report.SupplierName),
		HTML:    fmt.Sprintf("<p>Hi %s, Security requests your business risk decision for <strong>%s</strong> (Score: %.1f%%, Open Risks: %d). <a href='%s%s'>Open Decision Page (No Login Needed)</a></p>", html.EscapeString(req.ApproverName), html.EscapeString(report.SupplierName), report.ComplianceScore, openRisks, s.cfg.AppURL, publicPath),
	})

	s.auditLog(r, "business_approval.requested", "connection", connID, map[string]string{"approver_email": req.ApproverEmail})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":          id,
		"token":       rawToken,
		"public_path": publicPath,
		"expires_at":  expires,
	})
}

func (s *Server) handleListBusinessApprovals(w http.ResponseWriter, r *http.Request) {
	connID := chi.URLParam(r, "id")
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, approver_name, approver_email, status, decision_comment, expires_at, decided_at, created_at
		FROM business_approval_requests WHERE connection_id = $1 ORDER BY created_at DESC
	`, connID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, email, st, comment string
		var exp, created time.Time
		var decided *time.Time
		if rows.Scan(&id, &name, &email, &st, &comment, &exp, &decided, &created) == nil {
			out = append(out, map[string]any{
				"id": id, "approver_name": name, "approver_email": email, "status": st,
				"decision_comment": comment, "expires_at": exp, "decided_at": decided, "created_at": created,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"approvals": out})
}

func (s *Server) handleGetPublicApproval(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	var id, name, email, st, comment string
	var snapRaw []byte
	var exp time.Time
	var decided *time.Time
	err := s.pool.QueryRow(r.Context(), `
		SELECT id, approver_name, approver_email, context_snapshot_json, status, decision_comment, expires_at, decided_at
		FROM business_approval_requests WHERE token_hash = $1
	`, crypto.SHA256Hex(token)).Scan(&id, &name, &email, &snapRaw, &st, &comment, &exp, &decided)
	if err != nil {
		writeError(w, http.StatusNotFound, "approval link invalid or not found")
		return
	}
	if st == "pending" && time.Now().After(exp) {
		st = "expired"
	}
	var snap map[string]any
	_ = json.Unmarshal(snapRaw, &snap)
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "approver_name": name, "approver_email": email,
		"context": snap, "status": st, "decision_comment": comment,
		"expires_at": exp, "decided_at": decided,
	})
}

func (s *Server) handleDecidePublicApproval(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	var req struct {
		Decision string `json:"decision"` // approved or rejected
		Comment  string `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil || (req.Decision != "approved" && req.Decision != "rejected") {
		writeError(w, http.StatusBadRequest, "decision must be approved or rejected")
		return
	}
	var id, connID, approverEmail, clientOrgID string
	err := s.pool.QueryRow(r.Context(), `
		UPDATE business_approval_requests bar
		SET status = $1, decision_comment = $2, decided_at = NOW()
		FROM connections c
		WHERE bar.connection_id = c.id AND bar.token_hash = $3 AND bar.status = 'pending' AND bar.expires_at > NOW()
		RETURNING bar.id, bar.connection_id, bar.approver_email, c.client_org_id
	`, req.Decision, req.Comment, crypto.SHA256Hex(token)).Scan(&id, &connID, &approverEmail, &clientOrgID)
	if err != nil {
		writeError(w, http.StatusConflict, "approval link already decided, invalid, or expired")
		return
	}

	// Record formal connection_review reflecting executive risk acceptance
	reviewStatus := "reviewed_approved"
	if req.Decision == "rejected" {
		reviewStatus = "reviewed_rejected"
	}
	_, _ = s.pool.Exec(r.Context(), `
		INSERT INTO connection_reviews (connection_id, status, summary_notes)
		VALUES ($1, $2, $3)
	`, connID, reviewStatus, fmt.Sprintf("Executive Boss Approval (%s) by %s: %s", req.Decision, approverEmail, req.Comment))

	// Permanent audit log entry with executive identity & timestamp
	_, _ = s.pool.Exec(r.Context(), `
		INSERT INTO audit_logs (org_id, actor_label, action, resource_type, resource_id, after_json, ip_address)
		VALUES ($1, $2, $3, 'business_approval', $4, $5, $6)
	`, clientOrgID, "Executive: "+approverEmail, "business_approval."+req.Decision, id,
		fmt.Sprintf(`{"decision":%q,"comment":%q}`, req.Decision, req.Comment), r.RemoteAddr)

	// Fire outbound procurement webhook
	evName := "vendor.approved"
	if req.Decision == "rejected" {
		evName = "vendor.rejected"
	}
	_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskDispatchEvent, "critical", map[string]any{
		"org_id":     clientOrgID,
		"event_type": evName,
		"data": map[string]any{
			"connection_id": connID,
			"approved_by":   approverEmail,
			"decision":      req.Decision,
			"summary":       fmt.Sprintf("Executive %s %s vendor onboarding", approverEmail, req.Decision),
		},
	})

	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": req.Decision, "decided_at": time.Now().UTC()})
}
