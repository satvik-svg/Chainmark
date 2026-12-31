package server

import (
	"fmt"
	"html"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"chainmark/backend/internal/integrations"
	"chainmark/backend/internal/jobs"
)

func (s *Server) handleGetOrg(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var name, slug, domain, industry, orgType, regNum, tcURL string
	var aiEnabled, verified, mfaRequired bool
	err := s.pool.QueryRow(r.Context(), `
		SELECT name, slug, COALESCE(primary_domain, ''), COALESCE(industry, ''), org_type,
		       COALESCE(company_reg_number, ''), COALESCE(trust_centre_url, ''), ai_enabled, is_verified_client, mfa_required
		FROM organisations WHERE id = $1
	`, ac.ActiveOrgID).Scan(&name, &slug, &domain, &industry, &orgType, &regNum, &tcURL, &aiEnabled, &verified, &mfaRequired)
	if err != nil {
		writeError(w, http.StatusNotFound, "organisation not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": ac.ActiveOrgID, "name": name, "slug": slug, "primary_domain": domain,
		"industry": industry, "org_type": orgType, "company_reg_number": regNum,
		"trust_centre_url": tcURL, "ai_enabled": aiEnabled, "is_verified_client": verified,
		"mfa_required": mfaRequired,
	})
}

var validOrgTypes = map[string]bool{"client": true, "supplier": true, "both": true, "federated_parent": true}

func (s *Server) handleUpdateOrg(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "change organisation settings") {
		return
	}
	var req struct {
		Name             *string `json:"name"`
		PrimaryDomain    *string `json:"primary_domain"`
		Industry         *string `json:"industry"`
		OrgType          *string `json:"org_type"`
		CompanyRegNumber *string `json:"company_reg_number"`
		TrustCentreURL   *string `json:"trust_centre_url"`
		AIEnabled        *bool   `json:"ai_enabled"`
		MFARequired      *bool   `json:"mfa_required"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.OrgType != nil && !validOrgTypes[*req.OrgType] {
		writeError(w, http.StatusBadRequest, "org_type must be client, supplier, both, or federated_parent")
		return
	}
	if req.Name != nil && (strings.TrimSpace(*req.Name) == "" || len(*req.Name) > 120) {
		writeError(w, http.StatusBadRequest, "name must be 1-120 characters")
		return
	}
	if req.TrustCentreURL != nil && strings.TrimSpace(*req.TrustCentreURL) != "" {
		u := strings.ToLower(strings.TrimSpace(*req.TrustCentreURL))
		if len(u) > 500 || strings.ContainsAny(u, " <>\"'") || (strings.Contains(u, "://") && !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://")) {
			writeError(w, http.StatusBadRequest, "trust_centre_url must be an http(s) URL")
			return
		}
	}
	if req.AIEnabled != nil && *req.AIEnabled && !ac.IsPlatformAdmin {
		var currentAI bool
		if err := s.pool.QueryRow(r.Context(), `SELECT ai_enabled FROM organisations WHERE id = $1`, ac.ActiveOrgID).Scan(&currentAI); err == nil && !currentAI {
			writeError(w, http.StatusForbidden, "AI features are disabled by platform administration; contact your platform admin to re-enable")
			return
		}
	}
	_, err := s.pool.Exec(r.Context(), `
		UPDATE organisations SET
			name = COALESCE($1, name),
			primary_domain = COALESCE($2, primary_domain),
			industry = COALESCE($3, industry),
			org_type = COALESCE($4, org_type),
			company_reg_number = COALESCE($5, company_reg_number),
			trust_centre_url = COALESCE($6, trust_centre_url),
			ai_enabled = COALESCE($7, ai_enabled),
			mfa_required = COALESCE($8, mfa_required),
			updated_at = NOW()
		WHERE id = $9
	`, req.Name, req.PrimaryDomain, req.Industry, req.OrgType, req.CompanyRegNumber, req.TrustCentreURL, req.AIEnabled, req.MFARequired, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "org.updated", "organisation", ac.ActiveOrgID, req)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleCreateOrg(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name     string `json:"name"`
		Domain   string `json:"domain"`
		OrgType  string `json:"org_type"`
		Industry string `json:"industry"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" || len(req.Name) > 120 {
		writeError(w, http.StatusBadRequest, "name (1-120 characters) is required")
		return
	}
	if req.OrgType == "" {
		req.OrgType = "both"
	}
	if !validOrgTypes[req.OrgType] {
		writeError(w, http.StatusBadRequest, "org_type must be client, supplier, both, or federated_parent")
		return
	}
	norm := normalizeOrgName(req.Name)
	slug := fmt.Sprintf("%s-%d", norm, time.Now().Unix()%100000)
	var orgID string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO organisations (name, slug, normalized_name, primary_domain, industry, org_type, is_verified_client)
		VALUES ($1, $2, $3, $4, COALESCE(NULLIF($5, ''), 'Technology'), $6, TRUE) RETURNING id
	`, req.Name, slug, norm, strings.ToLower(strings.TrimSpace(req.Domain)), req.Industry, req.OrgType).Scan(&orgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	_, _ = s.pool.Exec(r.Context(), `INSERT INTO org_memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')`, orgID, ac.UserID)
	var defPolicyID string
	_ = s.pool.QueryRow(r.Context(), `
		INSERT INTO policies (client_org_id, name, description, is_default)
		VALUES ($1, 'Standard Enterprise Policy', 'Default baseline requiring all core controls.', TRUE)
		RETURNING id
	`, orgID).Scan(&defPolicyID)
	if defPolicyID != "" {
		_, _ = s.pool.Exec(r.Context(), `
			INSERT INTO policy_rules (policy_id, control_id, is_required, threshold_json, severity)
			SELECT $1, c.id, TRUE, c.default_threshold_json, 'high'
			FROM controls c
			JOIN control_domains d ON d.id = c.domain_id
			JOIN framework_versions fv ON fv.id = d.framework_version_id
			WHERE fv.is_active = TRUE
			ON CONFLICT (policy_id, control_id) DO NOTHING
		`, defPolicyID)
	}
	_, _ = s.pool.Exec(r.Context(), `INSERT INTO risk_matrix_configs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID)
	if ac.ActiveOrgID == "" && ac.SessionID != "" {
		_, _ = s.pool.Exec(r.Context(), `UPDATE sessions SET active_org_id = $1 WHERE id = $2`, orgID, ac.SessionID)
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": orgID, "name": req.Name, "slug": slug})
}

func (s *Server) handleListOrgUsers(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT u.id, u.email, u.full_name, u.mfa_enabled, m.role, m.created_at
		FROM org_memberships m JOIN users u ON u.id = m.user_id
		WHERE m.org_id = $1 ORDER BY m.created_at
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, email, name, role string
		var mfa bool
		var createdAt time.Time
		if rows.Scan(&id, &email, &name, &mfa, &role, &createdAt) == nil {
			out = append(out, map[string]any{"id": id, "email": email, "full_name": name, "mfa_enabled": mfa, "role": role, "created_at": createdAt})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": out})
}

func (s *Server) handleInviteOrgUser(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if ac.OrgRole != "owner" && ac.OrgRole != "admin" {
		writeError(w, http.StatusForbidden, "only organisation owners or admins can invite teammates")
		return
	}
	var req struct {
		Email    string `json:"email"`
		FullName string `json:"full_name"`
		Role     string `json:"role"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	if !isValidEmail(req.Email) {
		writeError(w, http.StatusBadRequest, "valid teammate email is required")
		return
	}
	if req.Role == "" {
		req.Role = "analyst"
	}
	if req.Role != "admin" && req.Role != "analyst" && req.Role != "viewer" {
		writeError(w, http.StatusBadRequest, "role must be admin, analyst, or viewer")
		return
	}

	var userID string
	err := s.pool.QueryRow(r.Context(), `SELECT id FROM users WHERE email = $1`, req.Email).Scan(&userID)
	if err != nil {
		writeError(w, http.StatusNotFound, "no registered Chainmark user found with that email yet; ask them to sign up first")
		return
	}
	if userID == ac.UserID {
		writeError(w, http.StatusBadRequest, "you cannot invite or demote yourself")
		return
	}
	var existingRole string
	if s.pool.QueryRow(r.Context(), `SELECT role FROM org_memberships WHERE org_id = $1 AND user_id = $2`, ac.ActiveOrgID, userID).Scan(&existingRole) == nil && existingRole == "owner" {
		writeError(w, http.StatusBadRequest, "cannot overwrite an organisation owner's role")
		return
	}
	_, err = s.pool.Exec(r.Context(), `
		INSERT INTO org_memberships (org_id, user_id, role) VALUES ($1, $2, $3)
		ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role WHERE org_memberships.role <> 'owner'
	`, ac.ActiveOrgID, userID, req.Role)
	if err != nil {
		writeServerError(w, err, "failed to add teammate")
		return
	}
	s.auditLog(r, "org.user_invited", "user", userID, map[string]string{"email": req.Email, "role": req.Role})
	writeJSON(w, http.StatusCreated, map[string]any{"user_id": userID, "email": req.Email, "role": req.Role})
}

func (s *Server) handleUpdateOrgUserRole(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if ac.OrgRole != "owner" && ac.OrgRole != "admin" {
		writeError(w, http.StatusForbidden, "only organisation owners or admins can change roles")
		return
	}
	targetUserID := chi.URLParam(r, "id")
	if !isValidUUID(targetUserID) {
		writeError(w, http.StatusBadRequest, "invalid user id")
		return
	}
	var req struct {
		Role string `json:"role"`
	}
	if err := decodeJSON(r, &req); err != nil || (req.Role != "admin" && req.Role != "analyst" && req.Role != "viewer") {
		writeError(w, http.StatusBadRequest, "role must be admin, analyst, or viewer")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE org_memberships SET role = $1 WHERE org_id = $2 AND user_id = $3 AND role <> 'owner'
	`, req.Role, ac.ActiveOrgID, targetUserID)
	if err != nil || tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "member not found or owner role cannot be demoted")
		return
	}
	s.auditLog(r, "org.user_role_updated", "user", targetUserID, map[string]string{"role": req.Role})
	writeJSON(w, http.StatusOK, map[string]any{"user_id": targetUserID, "role": req.Role})
}

// Searches ONLY public/network organisations (never leaks another client's silent private vendor pages).
func (s *Server) handleSearchNetworkOrgs(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(strings.ToLower(r.URL.Query().Get("q")))
	domain := strings.TrimSpace(strings.ToLower(r.URL.Query().Get("domain")))
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, name, COALESCE(primary_domain, ''), COALESCE(industry, ''), COALESCE(trust_centre_url, '')
		FROM organisations
		WHERE is_private_record = FALSE AND org_type IN ('supplier','both') AND id IN (SELECT supplier_id FROM directory_listings WHERE visibility IN ('listed','limited'))
		  AND ($1 = '' OR LOWER(name) LIKE '%' || $1 || '%' OR normalized_name LIKE '%' || $1 || '%')
		  AND ($2 = '' OR LOWER(COALESCE(primary_domain, '')) LIKE '%' || $2 || '%')
		ORDER BY name LIMIT 25
	`, q, domain)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, dom, ind, tc string
		if rows.Scan(&id, &name, &dom, &ind, &tc) == nil {
			out = append(out, map[string]any{"id": id, "name": name, "primary_domain": dom, "industry": ind, "trust_centre_url": tc})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"organisations": out})
}

// MODE A: Silent Private Vendor Page — strictly isolated to Client org, sends ZERO emails.
func (s *Server) handleCreatePrivateVendor(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name           string `json:"name"`
		Domain         string `json:"domain"`
		Industry       string `json:"industry"`
		Criticality    string `json:"criticality"`
		TrustCentreURL string `json:"trust_centre_url"`
		PolicyID       string `json:"policy_id"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" || len(req.Name) > 120 {
		writeError(w, http.StatusBadRequest, "vendor name (1-120 characters) is required")
		return
	}
	if req.Criticality == "" {
		req.Criticality = "medium"
	}
	if req.Criticality != "critical" && req.Criticality != "high" && req.Criticality != "medium" && req.Criticality != "low" {
		writeError(w, http.StatusBadRequest, "criticality must be critical, high, medium, or low")
		return
	}
	norm := normalizeOrgName(req.Name)
	dom := strings.ToLower(strings.TrimSpace(req.Domain))
	var dupExists bool
	_ = s.pool.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM connections c
			JOIN organisations o ON o.id = c.supplier_org_id
			WHERE c.client_org_id = $1
			  AND (o.normalized_name = $2 OR ($3 <> '' AND lower(COALESCE(o.primary_domain, '')) = $3))
		)
	`, ac.ActiveOrgID, norm, dom).Scan(&dupExists)
	if dupExists {
		writeError(w, http.StatusConflict, "A vendor with this name or domain already exists in your portfolio.")
		return
	}
	slug := fmt.Sprintf("priv-%s-%d", norm, time.Now().UnixNano()%1000000)

	var supplierID string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO organisations (name, slug, normalized_name, primary_domain, industry, org_type, is_verified_client, is_private_record, private_owner_org_id, trust_centre_url)
		VALUES ($1, $2, $3, NULLIF($4, ''), COALESCE(NULLIF($5, ''), 'Technology'), 'supplier', FALSE, TRUE, $6, NULLIF($7, ''))
		RETURNING id
	`, req.Name, slug, norm, strings.ToLower(strings.TrimSpace(req.Domain)), req.Industry, ac.ActiveOrgID, strings.TrimSpace(req.TrustCentreURL)).Scan(&supplierID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	if req.PolicyID == "" {
		_ = s.pool.QueryRow(r.Context(), `SELECT id FROM policies WHERE client_org_id = $1 ORDER BY is_default DESC, created_at LIMIT 1`, ac.ActiveOrgID).Scan(&req.PolicyID)
	}

	var connID string
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO connections (client_org_id, supplier_org_id, mode, criticality, policy_id, next_review_due_at)
		VALUES ($1, $2, 'private_only', $3, NULLIF($4, '')::uuid, NOW() + INTERVAL '365 days')
		RETURNING id
	`, ac.ActiveOrgID, supplierID, req.Criticality, req.PolicyID).Scan(&connID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	// Register domain for live outside-in scanning (no email sent!)
	if dom := strings.ToLower(strings.TrimSpace(req.Domain)); dom != "" {
		_, _ = s.pool.Exec(r.Context(), `
			INSERT INTO external_assets (supplier_org_id, asset_type, value, status, discovery_status)
			VALUES ($1, 'domain', $2, 'active', 'verified') ON CONFLICT DO NOTHING
		`, supplierID, dom)
	}

	// Automatically fetch Trust Centre if URL was provided
	if tc := strings.TrimSpace(req.TrustCentreURL); tc != "" {
		_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskTrustCentre, "default", map[string]string{
			"supplier_org_id": supplierID,
			"url":             tc,
		})
	}

	// Check if a matching public network org already exists (just as a helpful non-intrusive hint)
	var possibleMatchID, possibleMatchName string
	_ = s.pool.QueryRow(r.Context(), `
		SELECT id, name FROM organisations
		WHERE is_private_record = FALSE AND (normalized_name = $1 OR ($2 <> '' AND primary_domain = $2))
		LIMIT 1
	`, norm, strings.ToLower(strings.TrimSpace(req.Domain))).Scan(&possibleMatchID, &possibleMatchName)

	s.auditLog(r, "vendor.private_created", "connection", connID, map[string]any{
		"supplier_name": req.Name, "mode": "private_only", "emails_sent": 0,
	})

	writeJSON(w, http.StatusCreated, map[string]any{
		"connection_id":   connID,
		"supplier_org_id": supplierID,
		"mode":            "private_only",
		"emails_sent":     0,
		"network_hint":    map[string]string{"id": possibleMatchID, "name": possibleMatchName},
	})
}

// inviteEmailDailyBudget caps vendor invite emails per client organisation per rolling 24 hours.
const inviteEmailDailyBudget = 25

// MODE B: Explicit Network Invite / Connect — verified clients only, Redis cooldown, vendor must approve.
func (s *Server) handleInviteNetworkVendor(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		ProductID          string `json:"product_id"`
		StandardPolicy     bool   `json:"standard_policy"`
		ExistingSupplierID string `json:"existing_supplier_id"`
		Name               string `json:"name"`
		Domain             string `json:"domain"`
		InviteEmail        string `json:"invite_email"`
		Criticality        string `json:"criticality"`
		PolicyID           string `json:"policy_id"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Criticality == "" {
		req.Criticality = "medium"
	}

	// Anti-spam check 1: Client must be verified
	var isVerified bool
	var clientName string
	_ = s.pool.QueryRow(r.Context(), `SELECT is_verified_client, name FROM organisations WHERE id = $1`, ac.ActiveOrgID).Scan(&isVerified, &clientName)
	if !isVerified {
		writeError(w, http.StatusForbidden, "only verified client organisations can send vendor network invites")
		return
	}

	// Anti-spam check 2: validate email + 72-hour Redis cooldown per (client, email)
	req.InviteEmail = strings.TrimSpace(strings.ToLower(req.InviteEmail))
	if req.InviteEmail != "" && !isValidEmail(req.InviteEmail) {
		writeError(w, http.StatusBadRequest, "please provide a valid vendor invite email")
		return
	}
	// A vendor typed in by hand may already be in the portfolio under the same
	// email or domain. A vendor picked from the directory is known exactly: its
	// other products can each be connected, and a second connection to the same
	// product or company is refused further down.
	if req.ExistingSupplierID == "" {
		dom := strings.ToLower(strings.TrimSpace(req.Domain))
		var dupInvite bool
		if err := s.pool.QueryRow(r.Context(), `
			SELECT EXISTS(
				SELECT 1 FROM connections c
				JOIN organisations o ON o.id = c.supplier_org_id
				WHERE c.client_org_id = $1
				  AND c.mode IN ('private_only', 'network_invited', 'network_connected')
				  AND (
				    ($2 <> '' AND lower(COALESCE(c.invite_email, '')) = $2)
				    OR ($3 <> '' AND lower(COALESCE(o.primary_domain, '')) = $3)
				  )
			)
		`, ac.ActiveOrgID, req.InviteEmail, dom).Scan(&dupInvite); err != nil {
			writeServerError(w, err, "request failed; please try again")
			return
		}
		if dupInvite {
			writeError(w, http.StatusConflict, "This vendor is already invited or connected in your portfolio.")
			return
		}
	}
	if req.InviteEmail != "" {
		// Durable checks (shared by every serverless instance): one email per
		// address per 72 hours, and a rolling daily budget per organisation.
		var recentSame, recentTotal int
		_ = s.pool.QueryRow(r.Context(), `
			SELECT count(*) FILTER (WHERE lower(invite_email) = $2 AND invited_at > NOW() - INTERVAL '72 hours'),
			       count(*) FILTER (WHERE invited_at > NOW() - INTERVAL '24 hours')
			FROM connections WHERE client_org_id = $1 AND invite_email IS NOT NULL
		`, ac.ActiveOrgID, req.InviteEmail).Scan(&recentSame, &recentTotal)
		if recentTotal >= inviteEmailDailyBudget {
			writeError(w, http.StatusTooManyRequests, fmt.Sprintf("invite limit reached: at most %d vendor invite emails per organisation per 24 hours", inviteEmailDailyBudget))
			return
		}
		if recentSame > 0 || !s.dispatcher.CheckInviteCooldown(r.Context(), ac.ActiveOrgID, req.InviteEmail) {
			writeError(w, http.StatusTooManyRequests, "invite cooldown active: cannot re-invite the same vendor email within 72 hours")
			return
		}
	}

	supplierID := req.ExistingSupplierID
	if req.ProductID != "" {
		var ok bool
		if supplierID == "" || s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM products WHERE id=$1 AND supplier_org_id=$2)`, req.ProductID, supplierID).Scan(&ok) != nil || !ok {
			writeError(w, 400, "invalid product")
			return
		}
	}
	if supplierID != "" {
		var ok bool
		if s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 `+visibleListing+`)`, ac.ActiveOrgID, supplierID).Scan(&ok) != nil || !ok {
			writeError(w, 403, "listing unavailable")
			return
		}
	}
	if req.PolicyID != "" && req.StandardPolicy {
		writeError(w, http.StatusBadRequest, "cannot combine standard_policy with a custom policy_id")
		return
	}
	if req.PolicyID != "" {
		var ok bool
		if s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM policies WHERE id=$1 AND client_org_id=$2)`, req.PolicyID, ac.ActiveOrgID).Scan(&ok) != nil || !ok {
			writeError(w, 400, "invalid policy")
			return
		}
	}
	duplicateHint := ""

	if supplierID == "" {
		if strings.TrimSpace(req.Name) == "" || len(req.Name) > 120 {
			writeError(w, http.StatusBadRequest, "existing_supplier_id or vendor name (1-120 chars) is required")
			return
		}
		norm := normalizeOrgName(req.Name)
		dom := strings.ToLower(strings.TrimSpace(req.Domain))

		// Identity matching never merges on claims anyone can make. Names and
		// primary domains are self-declared and unverified, so they only produce
		// a hint. The one automatic match is an invite email that belongs to a
		// person who has verified it and is an owner or admin of a supplier org.
		var existingID, existingName string
		if req.InviteEmail != "" {
			_ = s.pool.QueryRow(r.Context(), `
				SELECT o.id, o.name
				FROM users u
				JOIN org_memberships m ON m.user_id = u.id AND m.role IN ('owner', 'admin')
				JOIN organisations o ON o.id = m.org_id
				WHERE u.email = $1 AND u.email_verified_at IS NOT NULL
				  AND o.is_private_record = FALSE AND o.org_type IN ('supplier', 'both') AND o.id <> $2
				ORDER BY m.created_at LIMIT 1
			`, req.InviteEmail, ac.ActiveOrgID).Scan(&existingID, &existingName)
		}

		if existingID != "" {
			supplierID = existingID
			duplicateHint = fmt.Sprintf("Matched existing network organisation '%s' (the invite email belongs to one of its verified admins)", existingName)
		} else {
			var similarName string
			_ = s.pool.QueryRow(r.Context(), `
				SELECT name FROM organisations
				WHERE is_private_record = FALSE AND id <> $3 AND org_type IN ('supplier', 'both')
				  AND (normalized_name = $1 OR ($2 <> '' AND primary_domain = $2))
				LIMIT 1
			`, norm, dom, ac.ActiveOrgID).Scan(&similarName)
			if similarName != "" {
				duplicateHint = fmt.Sprintf("A network organisation named '%s' looks similar. A new record was created; if they are the same company, request a merge once the vendor confirms.", similarName)
			}
			slug := fmt.Sprintf("%s-%d", norm, time.Now().Unix()%100000)
			err := s.pool.QueryRow(r.Context(), `
				INSERT INTO organisations (name, slug, normalized_name, primary_domain, org_type, is_verified_client, is_private_record)
				VALUES ($1, $2, $3, NULLIF($4, ''), 'supplier', FALSE, FALSE)
				RETURNING id
			`, req.Name, slug, norm, dom).Scan(&supplierID)
			if err != nil {
				writeServerError(w, err, "failed to create supplier record")
				return
			}
			if dom != "" {
				_, _ = s.pool.Exec(r.Context(), `
					INSERT INTO external_assets (supplier_org_id, asset_type, value, status, discovery_status)
					VALUES ($1, 'domain', $2, 'active', 'verified') ON CONFLICT DO NOTHING
				`, supplierID, dom)
			}
		}
	}

	// Check if vendor previously blocked this client
	var existingMode string
	_ = s.pool.QueryRow(r.Context(), `SELECT mode FROM connections WHERE client_org_id = $1 AND supplier_org_id = $2 AND product_id IS NOT DISTINCT FROM NULLIF($3,'')::uuid`, ac.ActiveOrgID, supplierID, req.ProductID).Scan(&existingMode)
	var blocked bool
	if err := s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM directory_enquiries WHERE supplier_id=$1 AND buyer_id=$2 AND status='blocked')`, supplierID, ac.ActiveOrgID).Scan(&blocked); err != nil || blocked {
		writeError(w, 403, "request unavailable")
		return
	}
	if existingMode == "network_connected" || existingMode == "network_invited" {
		writeError(w, 409, "connection already active or pending")
		return
	}
	if existingMode == "blocked" {
		writeError(w, http.StatusForbidden, "this vendor has blocked connection requests from your organisation")
		return
	}

	if req.PolicyID == "" && !req.StandardPolicy {
		_ = s.pool.QueryRow(r.Context(), `SELECT id FROM policies WHERE client_org_id = $1 ORDER BY is_default DESC, created_at LIMIT 1`, ac.ActiveOrgID).Scan(&req.PolicyID)
	}

	conflict := "(client_org_id, supplier_org_id) WHERE product_id IS NULL"
	if req.ProductID != "" {
		conflict = "(client_org_id, supplier_org_id, product_id)"
	}
	var connID string
	err := s.pool.QueryRow(r.Context(), `
 INSERT INTO connections (client_org_id, supplier_org_id, mode, criticality, policy_id, product_id, invite_email, invited_at, next_review_due_at)
		VALUES ($1, $2, 'network_invited', $3, NULLIF($4, '')::uuid, NULLIF($6, '')::uuid, NULLIF($5, ''), NOW(), NOW() + INTERVAL '365 days')
		ON CONFLICT `+conflict+`
		DO UPDATE SET mode = 'network_invited', invite_email = EXCLUDED.invite_email, invited_at = NOW(), updated_at = NOW(), policy_id=EXCLUDED.policy_id WHERE connections.mode IN ('declined','revoked')
		RETURNING id
	`, ac.ActiveOrgID, supplierID, req.Criticality, req.PolicyID, req.InviteEmail, req.ProductID).Scan(&connID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	if req.InviteEmail != "" {
		_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskSendEmail, "critical", integrations.EmailPayload{
			To:      req.InviteEmail,
			Subject: fmt.Sprintf("%s requested your Chainmark security profile", clientName),
			HTML:    fmt.Sprintf("<p><strong>%s</strong> has invited your organisation to share your standardized security profile on Chainmark. <a href='%s/dashboard'>Review & Approve Request</a></p>", html.EscapeString(clientName), s.cfg.AppURL),
		})
	}

	s.auditLog(r, "vendor.network_invited", "connection", connID, map[string]any{"supplier_org_id": supplierID, "invite_email": req.InviteEmail})
	writeJSON(w, http.StatusCreated, map[string]any{
		"connection_id":   connID,
		"supplier_org_id": supplierID,
		"mode":            "network_invited",
		"duplicate_hint":  duplicateHint,
	})
}

func (s *Server) handleListConnections(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	side := r.URL.Query().Get("side") // "client" (default) or "supplier"

	var query string
	if side == "supplier" {
		query = `
			SELECT c.id, c.client_org_id, co.name, COALESCE(co.primary_domain, ''), c.supplier_org_id, so.name,
			       c.product_id, COALESCE(pr.name, ''), c.mode, c.criticality, c.policy_id,
			       COALESCE(p.name, (SELECT dp.name FROM policies dp WHERE dp.client_org_id = c.client_org_id AND dp.is_default = TRUE LIMIT 1), 'Standard Enterprise Policy'),
			       c.invite_email, c.next_review_due_at, c.created_at
			FROM connections c
			JOIN organisations co ON co.id = c.client_org_id
			JOIN organisations so ON so.id = c.supplier_org_id
			LEFT JOIN products pr ON pr.id = c.product_id
			LEFT JOIN policies p ON p.id = c.policy_id
			WHERE c.supplier_org_id = $1 AND c.mode <> 'private_only'
			ORDER BY c.created_at DESC
		`
	} else {
		query = `
			SELECT c.id, c.client_org_id, co.name, COALESCE(so.primary_domain, ''), c.supplier_org_id, so.name,
			       c.product_id, COALESCE(pr.name, ''), c.mode, c.criticality, c.policy_id,
			       COALESCE(p.name, (SELECT dp.name FROM policies dp WHERE dp.client_org_id = c.client_org_id AND dp.is_default = TRUE LIMIT 1), 'Standard Enterprise Policy'),
			       c.invite_email, c.next_review_due_at, c.created_at
			FROM connections c
			JOIN organisations co ON co.id = c.client_org_id
			JOIN organisations so ON so.id = c.supplier_org_id
			LEFT JOIN products pr ON pr.id = c.product_id
			LEFT JOIN policies p ON p.id = c.policy_id
			WHERE c.client_org_id = $1
			ORDER BY c.created_at DESC
		`
	}

	rows, err := s.pool.Query(r.Context(), query, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()

	out := []map[string]any{}
	for rows.Next() {
		var id, clientID, clientName, domain, supplierID, supplierName, prodName, mode, crit, polName string
		var prodID, polID, invEmail *string
		var nextDue *time.Time
		var createdAt time.Time
		if rows.Scan(&id, &clientID, &clientName, &domain, &supplierID, &supplierName, &prodID, &prodName, &mode, &crit, &polID, &polName, &invEmail, &nextDue, &createdAt) == nil {
			if side == "supplier" {
				polID = nil
				polName = ""
				crit = ""
				nextDue = nil
				invEmail = nil
			}
			out = append(out, map[string]any{
				"id": id, "client_org_id": clientID, "client_name": clientName,
				"supplier_org_id": supplierID, "supplier_name": supplierName, "domain": domain,
				"product_id": prodID, "product_name": prodName,
				"mode": mode, "criticality": crit, "policy_id": polID, "policy_name": polName,
				"invite_email": invEmail, "next_review_due_at": nextDue, "created_at": createdAt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"connections": out})
}

func (s *Server) handleGetConnection(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var clientID, supplierID, supplierName, domain, tcURL, prodName, mode, crit, notes string
	var prodID, polID *string
	var nextDue *time.Time
	err := s.pool.QueryRow(r.Context(), `
		SELECT c.client_org_id, c.supplier_org_id, so.name, COALESCE(so.primary_domain, ''), COALESCE(so.trust_centre_url, ''),
		       c.product_id, COALESCE(pr.name, ''), c.mode, c.criticality, c.policy_id, c.client_notes, c.next_review_due_at
		FROM connections c
		JOIN organisations so ON so.id = c.supplier_org_id
		LEFT JOIN products pr ON pr.id = c.product_id
		WHERE c.id = $1 AND (c.client_org_id = $2 OR (c.supplier_org_id = $2 AND c.mode <> 'private_only'))
	`, id, ac.ActiveOrgID).Scan(&clientID, &supplierID, &supplierName, &domain, &tcURL, &prodID, &prodName, &mode, &crit, &polID, &notes, &nextDue)
	if err != nil {
		writeError(w, http.StatusNotFound, "connection not found")
		return
	}
	if ac.ActiveOrgID != clientID {
		notes = ""
		crit = ""
		polID = nil
		nextDue = nil
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "client_org_id": clientID, "supplier_org_id": supplierID,
		"supplier_name": supplierName, "domain": domain, "trust_centre_url": tcURL,
		"product_id": prodID, "product_name": prodName, "mode": mode, "criticality": crit, "policy_id": polID,
		"client_notes": notes, "next_review_due_at": nextDue,
	})
}

func (s *Server) handleUpdateConnection(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var req struct {
		Criticality     *string `json:"criticality"`
		PolicyID        *string `json:"policy_id"`
		ProductID       *string `json:"product_id"`
		ClientNotes     *string `json:"client_notes"`
		NextReviewDueAt *string `json:"next_review_due_at"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Criticality != nil {
		c := *req.Criticality
		if c != "critical" && c != "high" && c != "medium" && c != "low" {
			writeError(w, http.StatusBadRequest, "criticality must be critical, high, medium, or low")
			return
		}
	}
	if req.PolicyID != nil && *req.PolicyID != "" {
		var ok bool
		if s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM policies WHERE id = $1 AND client_org_id = $2)`, *req.PolicyID, ac.ActiveOrgID).Scan(&ok) != nil || !ok {
			writeError(w, http.StatusBadRequest, "invalid policy")
			return
		}
	}
	if req.NextReviewDueAt != nil && strings.TrimSpace(*req.NextReviewDueAt) != "" {
		if _, err := time.Parse("2006-01-02", strings.TrimSpace(*req.NextReviewDueAt)); err != nil {
			writeError(w, http.StatusBadRequest, "next_review_due_at must be YYYY-MM-DD")
			return
		}
	}
	_, err := s.pool.Exec(r.Context(), `
		UPDATE connections SET
			criticality = COALESCE($1, criticality),
			policy_id = CASE WHEN $2::text IS NULL THEN policy_id ELSE NULLIF($2, '')::uuid END,
			product_id = COALESCE(NULLIF($3, '')::uuid, product_id),
			client_notes = COALESCE($4, client_notes),
			next_review_due_at = CASE WHEN $5::text IS NULL THEN next_review_due_at ELSE NULLIF($5, '')::date::timestamptz END,
			updated_at = NOW()
		WHERE id = $6 AND client_org_id = $7
	`, req.Criticality, req.PolicyID, req.ProductID, req.ClientNotes, req.NextReviewDueAt, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "connection.updated", "connection", id, req)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleRespondConnection(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var req struct {
		Decision string `json:"decision"` // approve, decline, block
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	newMode := ""
	switch req.Decision {
	case "approve":
		newMode = "network_connected"
	case "decline":
		newMode = "declined"
	case "block":
		newMode = "blocked"
	default:
		writeError(w, http.StatusBadRequest, "decision must be approve, decline, or block")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE connections SET mode = $1, approved_at = CASE WHEN $1 = 'network_connected' THEN NOW() ELSE approved_at END, updated_at = NOW()
		WHERE id = $2 AND supplier_org_id = $3 AND mode='network_invited'
	`, newMode, id, ac.ActiveOrgID)
	if err != nil || tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "connection request not found")
		return
	}
	s.auditLog(r, "connection.responded", "connection", id, map[string]string{"mode": newMode})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "mode": newMode})
}

func (s *Server) handleUpgradePrivateToNetwork(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var req struct {
		NetworkSupplierOrgID string `json:"network_supplier_org_id"`
	}
	if err := decodeJSON(r, &req); err != nil || req.NetworkSupplierOrgID == "" {
		writeError(w, http.StatusBadRequest, "network_supplier_org_id is required")
		return
	}
	if !isValidUUID(req.NetworkSupplierOrgID) {
		writeError(w, http.StatusBadRequest, "invalid network_supplier_org_id")
		return
	}
	// The target must be a real network supplier the client could also find and
	// invite through the directory (same visibility and block rules).
	var visible bool
	if s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 `+visibleListing+`)`, ac.ActiveOrgID, req.NetworkSupplierOrgID).Scan(&visible) != nil || !visible {
		writeError(w, http.StatusForbidden, "that supplier is not available to connect with")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE connections SET supplier_org_id = $1, mode = 'network_invited', invited_at = NOW(), updated_at = NOW()
		WHERE id = $2 AND client_org_id = $3 AND mode = 'private_only'
		  AND NOT EXISTS (
		      SELECT 1 FROM connections c2
		      WHERE c2.client_org_id = $3 AND c2.supplier_org_id = $1
		        AND c2.product_id IS NOT DISTINCT FROM connections.product_id
		  )
	`, req.NetworkSupplierOrgID, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusConflict, "connection is not a private record, or you already have a connection with that supplier")
		return
	}
	s.auditLog(r, "connection.upgraded_to_network", "connection", id, req)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListMergeRequests(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT mr.id, mr.source_org_id, so.name, mr.target_org_id, to2.name, mr.detection_reason, mr.status, mr.created_at,
		       COALESCE(mr.requesting_org_id::text, ''), COALESCE(ro.name, ''), mr.moved_connections,
		       EXISTS(SELECT 1 FROM org_memberships m WHERE m.org_id = mr.source_org_id AND m.role IN ('owner','admin'))
		FROM merge_requests mr
		JOIN organisations so ON so.id = mr.source_org_id
		JOIN organisations to2 ON to2.id = mr.target_org_id
		LEFT JOIN organisations ro ON ro.id = mr.requesting_org_id
		WHERE mr.source_org_id = $1 OR mr.target_org_id = $1 OR mr.requesting_org_id = $1
		ORDER BY mr.created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, sid, sname, tid, tname, reason, status, rid, rname string
		var moved int
		var sourceHasAdmins bool
		var createdAt time.Time
		if rows.Scan(&id, &sid, &sname, &tid, &tname, &reason, &status, &createdAt, &rid, &rname, &moved, &sourceHasAdmins) == nil {
			approver := mergeApproverOrg(rid, sid, tid)
			out = append(out, map[string]any{
				"id": id, "source_org_id": sid, "source_org_name": sname,
				"target_org_id": tid, "target_org_name": tname,
				"requesting_org_id": rid, "requesting_org_name": rname,
				"detection_reason": reason, "status": status, "created_at": createdAt,
				"moved_connections": moved,
				"approver_org_id":   approver,
				"can_approve":       status == "pending" && rid != "" && approver == ac.ActiveOrgID && isAdminRole(ac.OrgRole),
				"can_reject":        status == "pending" && isAdminRole(ac.OrgRole) && (approver == ac.ActiveOrgID || rid == ac.ActiveOrgID || rid == ""),
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"merge_requests": out})
}

// mergeApproverOrg decides who must consent to a merge. Normally the target
// (canonical) organisation approves, because connections arrive on it. When the
// target itself asks to absorb another record, the source organisation must
// confirm it really is the same company.
func mergeApproverOrg(requestingOrgID, sourceOrgID, targetOrgID string) string {
	if requestingOrgID != "" && requestingOrgID == targetOrgID {
		return sourceOrgID
	}
	return targetOrgID
}

// handleCreateMergeRequest records that source_org_id is a duplicate of
// target_org_id. Only owners/admins may ask, and only when their organisation
// is the source, the target, or a client with its own connection to the source.
func (s *Server) handleCreateMergeRequest(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "request organisation merges") {
		return
	}
	var req struct {
		SourceOrgID string `json:"source_org_id"`
		TargetOrgID string `json:"target_org_id"`
		Reason      string `json:"detection_reason"`
	}
	if err := decodeJSON(r, &req); err != nil || req.SourceOrgID == "" || req.TargetOrgID == "" {
		writeError(w, http.StatusBadRequest, "source_org_id and target_org_id are required")
		return
	}
	if !isValidUUID(req.SourceOrgID) || !isValidUUID(req.TargetOrgID) || req.SourceOrgID == req.TargetOrgID {
		writeError(w, http.StatusBadRequest, "source_org_id and target_org_id must be two different organisation ids")
		return
	}
	if len(req.Reason) > 500 {
		writeError(w, http.StatusBadRequest, "detection_reason must be 500 characters or fewer")
		return
	}
	ctx := r.Context()
	var srcPrivate, srcIsSupplier bool
	var srcOwner string
	if s.pool.QueryRow(ctx, `
		SELECT is_private_record, COALESCE(private_owner_org_id::text, ''), org_type IN ('supplier', 'both')
		FROM organisations WHERE id = $1
	`, req.SourceOrgID).Scan(&srcPrivate, &srcOwner, &srcIsSupplier) != nil {
		writeError(w, http.StatusNotFound, "source organisation not found")
		return
	}
	var tgtPrivate, tgtIsSupplier bool
	if s.pool.QueryRow(ctx, `
		SELECT is_private_record, org_type IN ('supplier', 'both') FROM organisations WHERE id = $1
	`, req.TargetOrgID).Scan(&tgtPrivate, &tgtIsSupplier) != nil || tgtPrivate {
		writeError(w, http.StatusNotFound, "target organisation not found")
		return
	}
	if !srcIsSupplier || !tgtIsSupplier {
		writeError(w, http.StatusBadRequest, "only supplier organisations can be merged")
		return
	}
	// A private vendor record belongs to exactly one client; nobody else may touch it.
	if srcPrivate && srcOwner != ac.ActiveOrgID {
		writeError(w, http.StatusNotFound, "source organisation not found")
		return
	}

	me := ac.ActiveOrgID
	switch {
	case me == req.SourceOrgID:
		// A vendor folding its own duplicate record into the canonical one.
	case me == req.TargetOrgID:
		// A vendor claiming a duplicate record. Someone who speaks for the source
		// must confirm, so the source needs an owner or admin.
		if srcPrivate {
			writeError(w, http.StatusForbidden, "private vendor records can only be merged by the client that owns them")
			return
		}
		var hasAdmins bool
		_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM org_memberships WHERE org_id = $1 AND role IN ('owner','admin'))`, req.SourceOrgID).Scan(&hasAdmins)
		if !hasAdmins {
			writeError(w, http.StatusUnprocessableEntity, "that record has no members who could confirm the merge; ask the clients connected to it to re-invite you instead")
			return
		}
	default:
		// A client pointing its own connection at the canonical organisation.
		var connected bool
		_ = s.pool.QueryRow(ctx, `
			SELECT EXISTS(SELECT 1 FROM connections WHERE client_org_id = $1 AND supplier_org_id = $2 AND product_id IS NULL)
		`, me, req.SourceOrgID).Scan(&connected)
		if !connected {
			writeError(w, http.StatusForbidden, "you can only request merges for organisations you are, or that you are connected to")
			return
		}
	}

	var dup bool
	_ = s.pool.QueryRow(ctx, `
		SELECT EXISTS(SELECT 1 FROM merge_requests WHERE source_org_id = $1 AND target_org_id = $2 AND requesting_org_id = $3 AND status = 'pending')
	`, req.SourceOrgID, req.TargetOrgID, me).Scan(&dup)
	if dup {
		writeError(w, http.StatusConflict, "an identical merge request is already pending")
		return
	}
	var id string
	err := s.pool.QueryRow(ctx, `
		INSERT INTO merge_requests (source_org_id, target_org_id, requested_by_user_id, requesting_org_id, detection_reason)
		VALUES ($1, $2, NULLIF($3, '')::uuid, $4, COALESCE(NULLIF($5, ''), 'Duplicate supplier identity'))
		RETURNING id
	`, req.SourceOrgID, req.TargetOrgID, ac.UserID, me, strings.TrimSpace(req.Reason)).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "merge_request.created", "merge_request", id, req)
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": id, "status": "pending",
		"approver_org_id": mergeApproverOrg(me, req.SourceOrgID, req.TargetOrgID),
	})
}

// handleResolveMergeRequest approves or rejects a pending merge.
//
// Approval comes from an owner/admin of the approver organisation (see
// mergeApproverOrg). The requester may withdraw its own request by rejecting.
// On approval, company-level connections move from source to target in one
// transaction: every one of them when the source or target asked (the vendor
// itself is consolidating), otherwise only the requesting client's own.
// Connections that would duplicate an existing one with the target stay put.
func (s *Server) handleResolveMergeRequest(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "resolve organisation merges") {
		return
	}
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid merge request id")
		return
	}
	var req struct {
		Decision string `json:"decision"` // approved or rejected
	}
	if err := decodeJSON(r, &req); err != nil || (req.Decision != "approved" && req.Decision != "rejected") {
		writeError(w, http.StatusBadRequest, "decision must be approved or rejected")
		return
	}
	ctx := r.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer tx.Rollback(ctx)

	var srcID, dstID, requester string
	err = tx.QueryRow(ctx, `
		SELECT source_org_id, target_org_id, COALESCE(requesting_org_id::text, '')
		FROM merge_requests WHERE id = $1 AND status = 'pending' FOR UPDATE
	`, id).Scan(&srcID, &dstID, &requester)
	if err != nil {
		writeError(w, http.StatusNotFound, "pending merge request not found")
		return
	}
	approver := mergeApproverOrg(requester, srcID, dstID)
	me := ac.ActiveOrgID
	if req.Decision == "approved" {
		if requester == "" {
			writeError(w, http.StatusConflict, "this merge request predates merge authorisation checks and can only be rejected; create a new request")
			return
		}
		if me != approver {
			writeError(w, http.StatusForbidden, "only the organisation being merged into (or, for a claimed duplicate, the duplicate itself) can approve this merge")
			return
		}
	} else if me != approver && me != requester && !(requester == "" && (me == srcID || me == dstID)) {
		writeError(w, http.StatusForbidden, "you are not a party to this merge request")
		return
	}

	moved := int64(0)
	if req.Decision == "approved" {
		vendorLevel := requester == srcID || requester == dstID
		tag, err := tx.Exec(ctx, `
			UPDATE connections c SET supplier_org_id = $1, updated_at = NOW()
			WHERE c.supplier_org_id = $2 AND c.product_id IS NULL
			  AND ($3 OR c.client_org_id = $4::uuid)
			  AND c.client_org_id <> $1
			  AND NOT EXISTS (
			      SELECT 1 FROM connections c2
			      WHERE c2.client_org_id = c.client_org_id AND c2.supplier_org_id = $1 AND c2.product_id IS NULL
			  )
		`, dstID, srcID, vendorLevel, requester)
		if err != nil {
			writeServerError(w, err, "failed to move connections")
			return
		}
		moved = tag.RowsAffected()
	}
	if _, err := tx.Exec(ctx, `
		UPDATE merge_requests SET status = $1, reviewed_by = NULLIF($2, '')::uuid, reviewed_at = NOW(), moved_connections = $3
		WHERE id = $4
	`, req.Decision, ac.UserID, moved, id); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "merge_request."+req.Decision, "merge_request", id, map[string]any{
		"source_org_id": srcID, "target_org_id": dstID, "requesting_org_id": requester, "moved_connections": moved,
	})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": req.Decision, "moved_connections": moved})
}

func (s *Server) handleFederatedOverview(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	subRows, err := s.pool.Query(r.Context(), `
		SELECT o.id, o.name, COALESCE(o.primary_domain, ''),
		       (SELECT count(*) FROM connections c WHERE c.client_org_id = o.id) AS vendor_count,
		       (SELECT count(*) FROM risks rk WHERE rk.client_org_id = o.id AND rk.status = 'open') AS open_risks
		FROM federated_sub_entities f
		JOIN organisations o ON o.id = f.child_org_id
		WHERE f.parent_org_id = $1
		ORDER BY o.name
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer subRows.Close()
	subs := []map[string]any{}
	totalVendors := 0
	totalRisks := 0
	for subRows.Next() {
		var id, name, dom string
		var vc, rc int
		if subRows.Scan(&id, &name, &dom, &vc, &rc) == nil {
			totalVendors += vc
			totalRisks += rc
			subs = append(subs, map[string]any{"id": id, "name": name, "domain": dom, "vendor_count": vc, "open_risks": rc})
		}
	}

	// Notices this organisation sent to its subsidiaries, and those its own parent
	// sent to it. The parent is not named: members of only the subsidiary must not
	// learn which organisation owns it.
	commRows, err := s.pool.Query(r.Context(), `
		(SELECT id, title, body, created_at, FALSE AS received
		 FROM federated_communications WHERE parent_org_id = $1 ORDER BY created_at DESC LIMIT 20)
		UNION ALL
		(SELECT fc.id, fc.title, fc.body, fc.created_at, TRUE
		 FROM federated_communications fc
		 JOIN federated_sub_entities f ON f.parent_org_id = fc.parent_org_id
		 WHERE f.child_org_id = $1 ORDER BY fc.created_at DESC LIMIT 20)
		ORDER BY created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer commRows.Close()
	sent, received := []map[string]any{}, []map[string]any{}
	for commRows.Next() {
		var id, title, body string
		var ts time.Time
		var fromParent bool
		if commRows.Scan(&id, &title, &body, &ts, &fromParent) == nil {
			notice := map[string]any{"id": id, "title": title, "body": body, "created_at": ts}
			if fromParent {
				received = append(received, notice)
			} else {
				sent = append(sent, notice)
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"sub_entities":      subs,
		"rolled_up_vendors": totalVendors,
		"rolled_up_risks":   totalRisks,
		"communications":    sent,
		"received":          received,
	})
}

// handleAddFederatedSubEntity links a subsidiary under the active (parent)
// organisation. Linking exposes the child's vendor and risk counts to the
// parent, so the caller must be an owner/admin of both organisations.
func (s *Server) handleAddFederatedSubEntity(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "manage federated sub-entities") {
		return
	}
	if ac.UserID == "" {
		writeError(w, http.StatusForbidden, "sub-entities must be linked by a signed-in owner or admin of both organisations")
		return
	}
	var req struct {
		ChildOrgID string `json:"child_org_id"`
		Name       string `json:"name"`
		Domain     string `json:"domain"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	childID := strings.TrimSpace(req.ChildOrgID)
	if childID != "" {
		if !isValidUUID(childID) || childID == ac.ActiveOrgID {
			writeError(w, http.StatusBadRequest, "invalid child_org_id")
			return
		}
		if !s.userIsOrgAdmin(r.Context(), ac.UserID, childID) {
			writeError(w, http.StatusForbidden, "you must be an owner or admin of the organisation you are adding as a sub-entity")
			return
		}
	}
	if childID == "" && strings.TrimSpace(req.Name) != "" {
		if len(req.Name) > 120 {
			writeError(w, http.StatusBadRequest, "name must be 120 characters or fewer")
			return
		}
		norm := normalizeOrgName(req.Name)
		dom := strings.ToLower(strings.TrimSpace(req.Domain))
		// First check if the user already belongs to an existing organisation matching this name/domain so rollups aggregate real vendors & risks!
		_ = s.pool.QueryRow(r.Context(), `
			SELECT o.id FROM organisations o
			JOIN org_memberships m ON m.org_id = o.id AND m.role IN ('owner', 'admin')
			WHERE m.user_id = $1 AND o.id <> $2
			  AND (o.normalized_name = $3 OR LOWER(o.name) = LOWER($4) OR ($5 <> '' AND LOWER(COALESCE(o.primary_domain,'')) = $5))
			LIMIT 1
		`, ac.UserID, ac.ActiveOrgID, norm, strings.TrimSpace(req.Name), dom).Scan(&childID)
		if childID == "" {
			slug := fmt.Sprintf("%s-%d", norm, time.Now().Unix()%100000)
			err := s.pool.QueryRow(r.Context(), `
				INSERT INTO organisations (name, slug, normalized_name, primary_domain, org_type, is_verified_client)
				VALUES ($1, $2, $3, NULLIF($4, ''), 'client', TRUE) RETURNING id
			`, req.Name, slug, norm, dom).Scan(&childID)
			if err != nil {
				writeServerError(w, err, "request failed; please try again")
				return
			}
			_, _ = s.pool.Exec(r.Context(), `INSERT INTO org_memberships (org_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`, childID, ac.UserID)
		}
	}
	if childID == "" {
		writeError(w, http.StatusBadRequest, "child_org_id or name is required")
		return
	}
	_, err := s.pool.Exec(r.Context(), `INSERT INTO federated_sub_entities (parent_org_id, child_org_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, ac.ActiveOrgID, childID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	// Only a client becomes a parent by type: a supplier would lose its vendor workspace.
	_, _ = s.pool.Exec(r.Context(), `UPDATE organisations SET org_type = 'federated_parent' WHERE id = $1 AND org_type = 'client'`, ac.ActiveOrgID)
	s.auditLog(r, "federated.sub_entity_added", "organisation", childID, nil)
	writeJSON(w, http.StatusCreated, map[string]any{"child_org_id": childID})
}

// handleRemoveFederatedSubEntity unlinks a subsidiary from the active (parent)
// organisation. The subsidiary keeps its people and data. Unlike linking, this
// shows nobody anything new, so being an owner/admin of the parent is enough.
func (s *Server) handleRemoveFederatedSubEntity(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "manage federated sub-entities") {
		return
	}
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid sub-entity id")
		return
	}
	var removed bool
	err := pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(r.Context(), `DELETE FROM federated_sub_entities WHERE parent_org_id = $1 AND child_org_id = $2`, ac.ActiveOrgID, id)
		if err != nil {
			return err
		}
		removed = tag.RowsAffected() > 0
		// Linking the first subsidiary turned a client into a parent.
		_, err = tx.Exec(r.Context(), `
			UPDATE organisations SET org_type = 'client'
			WHERE id = $1 AND org_type = 'federated_parent'
			  AND NOT EXISTS (SELECT 1 FROM federated_sub_entities WHERE parent_org_id = $1)
		`, ac.ActiveOrgID)
		return err
	})
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	// A colleague may have been first: the subsidiary is unlinked either way.
	if removed {
		s.auditLog(r, "federated.sub_entity_removed", "organisation", id, nil)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"removed": true})
}

func (s *Server) handleCreateFederatedComm(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "send federated communications") {
		return
	}
	var req struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Title) == "" || len(req.Title) > 200 || len(req.Body) > 10000 {
		writeError(w, http.StatusBadRequest, "title (1-200 characters) and body (up to 10,000) are required")
		return
	}
	var id string
	err := pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error {
		if err := tx.QueryRow(r.Context(), `
			INSERT INTO federated_communications (parent_org_id, title, body, created_by)
			VALUES ($1, $2, $3, NULLIF($4, '')::uuid) RETURNING id
		`, ac.ActiveOrgID, req.Title, req.Body, ac.UserID).Scan(&id); err != nil {
			return err
		}
		_, err := tx.Exec(r.Context(), `
			SELECT cm_notify(o.id, o.org_type = 'supplier', 'announcements', 'Notice from your parent company · ' || $2)
			FROM federated_sub_entities f JOIN organisations o ON o.id = f.child_org_id
			WHERE f.parent_org_id = $1
		`, ac.ActiveOrgID, req.Title)
		return err
	})
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}
