package server

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/integrations"
	"chainmark/backend/internal/jobs"
)

func (s *Server) handleGetOrg(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var name, slug, domain, industry, orgType, regNum, tcURL string
	var aiEnabled, verified bool
	err := s.pool.QueryRow(r.Context(), `
		SELECT name, slug, COALESCE(primary_domain, ''), COALESCE(industry, ''), org_type,
		       COALESCE(company_reg_number, ''), COALESCE(trust_centre_url, ''), ai_enabled, is_verified_client
		FROM organisations WHERE id = $1
	`, ac.ActiveOrgID).Scan(&name, &slug, &domain, &industry, &orgType, &regNum, &tcURL, &aiEnabled, &verified)
	if err != nil {
		writeError(w, http.StatusNotFound, "organisation not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": ac.ActiveOrgID, "name": name, "slug": slug, "primary_domain": domain,
		"industry": industry, "org_type": orgType, "company_reg_number": regNum,
		"trust_centre_url": tcURL, "ai_enabled": aiEnabled, "is_verified_client": verified,
	})
}

func (s *Server) handleUpdateOrg(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name             *string `json:"name"`
		PrimaryDomain    *string `json:"primary_domain"`
		Industry         *string `json:"industry"`
		OrgType          *string `json:"org_type"`
		CompanyRegNumber *string `json:"company_reg_number"`
		TrustCentreURL   *string `json:"trust_centre_url"`
		AIEnabled        *bool   `json:"ai_enabled"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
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
			updated_at = NOW()
		WHERE id = $8
	`, req.Name, req.PrimaryDomain, req.Industry, req.OrgType, req.CompanyRegNumber, req.TrustCentreURL, req.AIEnabled, ac.ActiveOrgID)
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
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}
	if req.OrgType == "" {
		req.OrgType = "both"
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
	_, _ = s.pool.Exec(r.Context(), `INSERT INTO policies (client_org_id, name, description, is_default) VALUES ($1, 'Standard Enterprise Policy', 'Default baseline policy', TRUE)`, orgID)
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
