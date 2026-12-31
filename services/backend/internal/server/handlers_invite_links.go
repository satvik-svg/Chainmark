package server

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/crypto"
)

func (s *Server) handleListInviteLinks(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "view invite links") {
		return
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT l.id, l.purpose, l.target_email, l.role, COALESCE(l.policy_id::text, ''),
		       COALESCE(p.name, ''), l.criticality, l.max_uses, l.use_count,
		       l.expires_at, l.revoked_at, l.created_at, COALESCE(l.invite_url, '')
		FROM invite_links l
		LEFT JOIN policies p ON p.id = l.policy_id
		WHERE l.org_id = $1
		ORDER BY l.created_at DESC
		LIMIT 100
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "Could not load invite links.")
		return
	}
	defer rows.Close()

	now := time.Now().UTC()
	out := []map[string]any{}
	for rows.Next() {
		var id, purpose, email, role, policyID, policyName, crit, inviteURL string
		var maxUses, useCount int
		var exp, created time.Time
		var revoked *time.Time
		if rows.Scan(&id, &purpose, &email, &role, &policyID, &policyName, &crit, &maxUses, &useCount, &exp, &revoked, &created, &inviteURL) == nil {
			status := "active"
			if revoked != nil {
				status = "revoked"
			} else if exp.Before(now) {
				status = "expired"
			} else if maxUses > 0 && useCount >= maxUses {
				status = "used"
			}
			out = append(out, map[string]any{
				"id":           id,
				"purpose":      purpose,
				"target_email": email,
				"role":         role,
				"policy_id":    policyID,
				"policy_name":  policyName,
				"criticality":  crit,
				"max_uses":     maxUses,
				"use_count":    useCount,
				"expires_at":   exp,
				"revoked_at":   revoked,
				"status":       status,
				"created_at":   created,
				"invite_url":   inviteURL,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"invite_links": out})
}

func (s *Server) handleCreateInviteLink(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "create invite links") {
		return
	}
	var req struct {
		Purpose       string `json:"purpose"` // vendor_connect or org_member
		TargetEmail   string `json:"target_email"`
		Role          string `json:"role"`
		PolicyID      string `json:"policy_id"`
		Criticality   string `json:"criticality"`
		ExpiresInDays *int   `json:"expires_in_days"`
		MultiUse      bool   `json:"multi_use"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload.")
		return
	}
	if req.Purpose != "vendor_connect" && req.Purpose != "org_member" {
		writeError(w, http.StatusBadRequest, "Purpose must be vendor_connect or org_member.")
		return
	}
	if req.Purpose == "org_member" {
		if !requireAdmin(w, ac, "create teammate invite links") {
			return
		}
	}
	req.TargetEmail = strings.TrimSpace(strings.ToLower(req.TargetEmail))
	if req.TargetEmail != "" && !isValidEmail(req.TargetEmail) {
		writeError(w, http.StatusBadRequest, "Please enter a valid email address.")
		return
	}
	if req.Role == "" {
		req.Role = "analyst"
	}
	if req.Role != "admin" && req.Role != "analyst" && req.Role != "viewer" {
		writeError(w, http.StatusBadRequest, "Role must be admin, analyst, or viewer.")
		return
	}
	if req.Criticality == "" {
		req.Criticality = "medium"
	}
	if req.Criticality != "critical" && req.Criticality != "high" && req.Criticality != "medium" && req.Criticality != "low" {
		writeError(w, http.StatusBadRequest, "Criticality must be critical, high, medium, or low.")
		return
	}
	if req.PolicyID != "" {
		// The link shows the policy's name to anyone who opens it, so it must be
		// one of this organisation's own.
		var own bool
		if !isValidUUID(req.PolicyID) || s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM policies WHERE id = $1 AND client_org_id = $2)`, req.PolicyID, ac.ActiveOrgID).Scan(&own) != nil || !own {
			writeError(w, http.StatusBadRequest, "Invalid policy selected.")
			return
		}
	}
	if req.Purpose == "vendor_connect" && req.PolicyID == "" {
		_ = s.pool.QueryRow(r.Context(), `SELECT id FROM policies WHERE client_org_id = $1 ORDER BY is_default DESC, created_at LIMIT 1`, ac.ActiveOrgID).Scan(&req.PolicyID)
	}
	expDays := 14
	if req.ExpiresInDays != nil {
		if *req.ExpiresInDays < 1 || *req.ExpiresInDays > 90 {
			writeError(w, http.StatusBadRequest, "Invite expiry must be between 1 and 90 days.")
			return
		}
		expDays = *req.ExpiresInDays
	}
	maxUses := 1
	if req.MultiUse {
		maxUses = 0
	}

	rawTok, err := crypto.RandomToken(32)
	if err != nil {
		writeServerError(w, err, "Could not generate invite token.")
		return
	}
	token := "cminv_" + rawTok
	expiresAt := time.Now().UTC().AddDate(0, 0, expDays)

	var id string
	inviteURL := strings.TrimRight(s.cfg.AppURL, "/") + "/invite/" + token
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO invite_links (token_hash, purpose, org_id, created_by, target_email, role, policy_id, criticality, max_uses, expires_at, invite_url)
		VALUES ($1, $2, $3, NULLIF($4, '')::uuid, $5, $6, NULLIF($7, '')::uuid, $8, $9, $10, $11)
		RETURNING id
	`, crypto.SHA256Hex(token), req.Purpose, ac.ActiveOrgID, ac.UserID, req.TargetEmail, req.Role, req.PolicyID, req.Criticality, maxUses, expiresAt, inviteURL).Scan(&id)
	if err != nil {
		writeServerError(w, err, "Could not create invite link.")
		return
	}

	s.auditLog(r, "invite_link.created", "invite_link", id, map[string]any{
		"purpose": req.Purpose, "target_email": req.TargetEmail, "role": req.Role, "multi_use": req.MultiUse,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":           id,
		"token":        token,
		"invite_url":   inviteURL,
		"purpose":      req.Purpose,
		"target_email": req.TargetEmail,
		"role":         req.Role,
		"criticality":  req.Criticality,
		"max_uses":     maxUses,
		"expires_at":   expiresAt,
	})
}

func (s *Server) handleRevokeInviteLink(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "revoke invite links") {
		return
	}
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "Invalid invite link ID.")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE invite_links SET revoked_at = NOW()
		WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL
	`, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "Could not revoke invite link.")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "Invite link not found or already revoked.")
		return
	}
	s.auditLog(r, "invite_link.revoked", "invite_link", id, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// Public endpoint: inspect an invite link before sign-up or login.
func (s *Server) handleGetPublicInvite(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(chi.URLParam(r, "token"))
	if token == "" {
		writeError(w, http.StatusBadRequest, "Invite token is required.")
		return
	}
	var (
		id, purpose, orgID, orgName, orgDomain, targetEmail, role, policyName, crit string
		maxUses, useCount                                                           int
		expiresAt                                                                   time.Time
		revokedAt                                                                   *time.Time
	)
	err := s.pool.QueryRow(r.Context(), `
		SELECT l.id, l.purpose, l.org_id, o.name, COALESCE(o.primary_domain, ''),
		       l.target_email, l.role, COALESCE(p.name, ''), l.criticality,
		       l.max_uses, l.use_count, l.expires_at, l.revoked_at
		FROM invite_links l
		JOIN organisations o ON o.id = l.org_id
		LEFT JOIN policies p ON p.id = l.policy_id
		WHERE l.token_hash = $1
	`, crypto.SHA256Hex(token)).Scan(
		&id, &purpose, &orgID, &orgName, &orgDomain, &targetEmail, &role, &policyName, &crit,
		&maxUses, &useCount, &expiresAt, &revokedAt,
	)
	if err != nil {
		writeError(w, http.StatusNotFound, "This invite link is invalid or could not be found.")
		return
	}
	if revokedAt != nil {
		writeError(w, http.StatusGone, "This invite link has been revoked.")
		return
	}
	if expiresAt.Before(time.Now().UTC()) {
		writeError(w, http.StatusGone, "This invite link has expired.")
		return
	}
	if maxUses > 0 && useCount >= maxUses {
		writeError(w, http.StatusGone, "This invite link has already been used.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"valid":        true,
		"id":           id,
		"purpose":      purpose,
		"org_id":       orgID,
		"org_name":     orgName,
		"org_domain":   orgDomain,
		"target_email": targetEmail,
		"role":         role,
		"policy_name":  policyName,
		"criticality":  crit,
		"expires_at":   expiresAt,
	})
}

// Authenticated endpoint: accept an invite link right after sign-up or login.
func (s *Server) handleAcceptInviteLink(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	token := strings.TrimSpace(chi.URLParam(r, "token"))
	if token == "" {
		writeError(w, http.StatusBadRequest, "Invite token is required.")
		return
	}
	if ac.UserID == "" {
		writeError(w, http.StatusForbidden, "Sign in to accept an invite link.")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeServerError(w, err, "Could not process invite.")
		return
	}
	defer tx.Rollback(r.Context())

	var (
		id, purpose, orgID, orgName, targetEmail, role, policyID, crit string
		maxUses, useCount                                              int
		expiresAt                                                      time.Time
		revokedAt                                                      *time.Time
	)
	err = tx.QueryRow(r.Context(), `
		SELECT l.id, l.purpose, l.org_id, o.name, l.target_email, l.role,
		       COALESCE(l.policy_id::text, ''), l.criticality, l.max_uses, l.use_count,
		       l.expires_at, l.revoked_at
		FROM invite_links l
		JOIN organisations o ON o.id = l.org_id
		WHERE l.token_hash = $1
		FOR UPDATE OF l
	`, crypto.SHA256Hex(token)).Scan(
		&id, &purpose, &orgID, &orgName, &targetEmail, &role, &policyID, &crit,
		&maxUses, &useCount, &expiresAt, &revokedAt,
	)
	if err != nil {
		writeError(w, http.StatusNotFound, "This invite link is invalid or could not be found.")
		return
	}
	if revokedAt != nil {
		writeError(w, http.StatusGone, "This invite link has been revoked.")
		return
	}
	if expiresAt.Before(time.Now().UTC()) {
		writeError(w, http.StatusGone, "This invite link has expired.")
		return
	}
	if maxUses > 0 && useCount >= maxUses {
		writeError(w, http.StatusGone, "This invite link has already been used.")
		return
	}
	if targetEmail != "" && !strings.EqualFold(ac.Email, targetEmail) {
		writeError(w, http.StatusForbidden, fmt.Sprintf("This invite link was issued for %s. Please sign in with that email address.", targetEmail))
		return
	}

	if purpose == "org_member" {
		tag, err := tx.Exec(r.Context(), `
			INSERT INTO org_memberships (org_id, user_id, role)
			VALUES ($1, $2, $3)
			ON CONFLICT (org_id, user_id) DO NOTHING
		`, orgID, ac.UserID, role)
		if err != nil {
			writeServerError(w, err, "Could not add you to the organisation.")
			return
		}
		joined := tag.RowsAffected() > 0
		if joined {
			if _, err := tx.Exec(r.Context(), `UPDATE invite_links SET use_count = use_count + 1 WHERE id = $1`, id); err != nil {
				writeServerError(w, err, "Could not redeem invite link.")
				return
			}
		} else if err := tx.QueryRow(r.Context(), `SELECT role FROM org_memberships WHERE org_id = $1 AND user_id = $2`, orgID, ac.UserID).Scan(&role); err != nil {
			writeServerError(w, err, "Could not process invite.")
			return
		}
		if ac.SessionID != "" {
			_, _ = tx.Exec(r.Context(), `UPDATE sessions SET active_org_id = $1 WHERE id = $2`, orgID, ac.SessionID)
		}
		if err := tx.Commit(r.Context()); err != nil {
			writeServerError(w, err, "Could not finish accepting invite.")
			return
		}
		// Someone who already belongs keeps their role, and the link stays usable
		// for the person it was meant for.
		message := fmt.Sprintf("You're already a member of %s.", orgName)
		if joined {
			message = fmt.Sprintf("You've joined %s as %s.", orgName, role)
			s.auditLog(r, "invite_link.accepted", "invite_link", id, map[string]any{"purpose": purpose, "org_id": orgID, "role": role})
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"purpose":  purpose,
			"org_id":   orgID,
			"org_name": orgName,
			"role":     role,
			"message":  message,
			"redirect": "/dashboard",
		})
		return
	}

	// vendor_connect: connect user's active org as a live approved vendor to the inviting client org
	if ac.ActiveOrgID == "" {
		writeError(w, http.StatusBadRequest, "Please create a vendor organisation before accepting this connection invite.")
		return
	}
	if ac.ActiveOrgID == orgID {
		writeError(w, http.StatusBadRequest, "You cannot connect your organisation to itself.")
		return
	}
	// Accepting shares this company's security profile with the client, the same
	// as approving a request, which people who can only look may not do.
	if ac.OrgRole == "viewer" {
		writeError(w, http.StatusForbidden, "You can only view this company, so you cannot connect it to a client. Ask an owner or admin to open this link.")
		return
	}
	var orgType string
	if err := tx.QueryRow(r.Context(), `SELECT org_type FROM organisations WHERE id = $1`, ac.ActiveOrgID).Scan(&orgType); err != nil {
		writeServerError(w, err, "Could not process invite.")
		return
	}
	if orgType != "supplier" && orgType != "both" {
		// Becoming a vendor changes the company itself, which only admins may do.
		if ac.OrgRole != "owner" && ac.OrgRole != "admin" {
			writeError(w, http.StatusForbidden, "Your company is not set up as a vendor yet. Ask an owner or admin to open this link.")
			return
		}
		if _, err := tx.Exec(r.Context(), `UPDATE organisations SET org_type = 'both', updated_at = NOW() WHERE id = $1`, ac.ActiveOrgID); err != nil {
			writeServerError(w, err, "Could not process invite.")
			return
		}
	}

	var connID, existingMode string
	err = tx.QueryRow(r.Context(), `
		SELECT id, mode FROM connections
		WHERE client_org_id = $1 AND supplier_org_id = $2 AND product_id IS NULL
		LIMIT 1
	`, orgID, ac.ActiveOrgID).Scan(&connID, &existingMode)
	if err == nil && connID != "" && existingMode == "network_connected" {
		// Already connected: do not overwrite existing policy or criticality, and do not burn a link use.
		_ = tx.Rollback(r.Context())
		writeJSON(w, http.StatusOK, map[string]any{
			"purpose":           purpose,
			"org_id":            orgID,
			"org_name":          orgName,
			"connection_id":     connID,
			"already_connected": true,
			"message":           fmt.Sprintf("You're already connected to %s.", orgName),
			"redirect":          "/dashboard?nav=profile&mode=vendor",
		})
		return
	}
	if _, err := tx.Exec(r.Context(), `UPDATE invite_links SET use_count = use_count + 1 WHERE id = $1`, id); err != nil {
		writeServerError(w, err, "Could not redeem invite link.")
		return
	}
	if err != nil || connID == "" {
		err = tx.QueryRow(r.Context(), `
			INSERT INTO connections (client_org_id, supplier_org_id, mode, criticality, policy_id, approved_at, next_review_due_at)
			VALUES ($1, $2, 'network_connected', $3, NULLIF($4, '')::uuid, NOW(), NOW() + INTERVAL '365 days')
			RETURNING id
		`, orgID, ac.ActiveOrgID, crit, policyID).Scan(&connID)
		if err != nil {
			writeServerError(w, err, "Could not create vendor connection.")
			return
		}
	} else {
		if _, err := tx.Exec(r.Context(), `
			UPDATE connections
			SET mode = 'network_connected',
			    criticality = $2,
			    policy_id = COALESCE(NULLIF($3, '')::uuid, policy_id),
			    approved_at = COALESCE(approved_at, NOW()),
			    updated_at = NOW()
			WHERE id = $1
		`, connID, crit, policyID); err != nil {
			writeServerError(w, err, "Could not update vendor connection.")
			return
		}
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeServerError(w, err, "Could not finish connecting.")
		return
	}
	s.auditLog(r, "invite_link.accepted", "invite_link", id, map[string]any{"purpose": purpose, "connection_id": connID, "client_org_id": orgID})
	writeJSON(w, http.StatusOK, map[string]any{
		"purpose":       purpose,
		"org_id":        orgID,
		"org_name":      orgName,
		"connection_id": connID,
		"message":       fmt.Sprintf("You're now connected to %s.", orgName),
		"redirect":      "/dashboard?nav=profile&mode=vendor",
	})
}
