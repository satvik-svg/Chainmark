package server

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/pquerna/otp/totp"

	"chainmark/backend/internal/crypto"
)

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
		FullName string `json:"full_name"`
		OrgName  string `json:"org_name"`
		Domain   string `json:"domain"`
		OrgType  string `json:"org_type"`
		Industry string `json:"industry"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	req.FullName = strings.TrimSpace(req.FullName)
	req.OrgName = strings.TrimSpace(req.OrgName)
	if !isValidEmail(req.Email) {
		writeError(w, http.StatusBadRequest, "please enter a valid work email address")
		return
	}
	if len(req.Password) < 8 || len(req.Password) > 128 || req.FullName == "" || len(req.FullName) > 120 || req.OrgName == "" || len(req.OrgName) > 120 {
		writeError(w, http.StatusBadRequest, "valid full_name (<=120), org_name (<=120), and password (8-128 chars) are required")
		return
	}
	if req.OrgType == "" {
		req.OrgType = "both"
	}
	if req.OrgType != "client" && req.OrgType != "supplier" && req.OrgType != "both" && req.OrgType != "federated_parent" {
		writeError(w, http.StatusBadRequest, "invalid org_type")
		return
	}
	if req.Industry == "" {
		req.Industry = "Technology"
	}
	if req.Domain == "" {
		if parts := strings.Split(req.Email, "@"); len(parts) == 2 {
			req.Domain = parts[1]
		}
	}

	pwHash, err := crypto.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "password hashing failed")
		return
	}

	ctx := r.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "db transaction failed")
		return
	}
	defer tx.Rollback(ctx)

	var userID string
	err = tx.QueryRow(ctx, `
		INSERT INTO users (email, password_hash, full_name, email_verified_at)
		VALUES ($1, $2, $3, NOW())
		RETURNING id
	`, req.Email, pwHash, req.FullName).Scan(&userID)
	if err != nil {
		writeError(w, http.StatusConflict, "an account with this email already exists")
		return
	}

	norm := normalizeOrgName(req.OrgName)
	slug := fmt.Sprintf("%s-%d", norm, time.Now().Unix()%100000)
	var orgID string
	err = tx.QueryRow(ctx, `
		INSERT INTO organisations (name, slug, normalized_name, primary_domain, industry, org_type, is_verified_client)
		VALUES ($1, $2, $3, $4, $5, $6, TRUE)
		RETURNING id
	`, req.OrgName, slug, norm, strings.ToLower(strings.TrimSpace(req.Domain)), req.Industry, req.OrgType).Scan(&orgID)
	if err != nil {
		writeServerError(w, err, "failed to create organisation")
		return
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO org_memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')
	`, orgID, userID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create membership")
		return
	}

	// Create default strict policy and risk matrix config for new org
	_, _ = tx.Exec(ctx, `
		INSERT INTO policies (client_org_id, name, description, is_default)
		VALUES ($1, 'Standard Enterprise Policy', 'Default baseline requiring all core controls.', TRUE)
	`, orgID)
	_, _ = tx.Exec(ctx, `INSERT INTO risk_matrix_configs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID)

	// Automatically register primary domain as an active external asset for scanning
	if req.Domain != "" && !strings.Contains(req.Domain, "gmail.") && !strings.Contains(req.Domain, "yahoo.") {
		_, _ = tx.Exec(ctx, `
			INSERT INTO external_assets (supplier_org_id, asset_type, value, status, discovery_status)
			VALUES ($1, 'domain', $2, 'active', 'verified') ON CONFLICT DO NOTHING
		`, orgID, strings.ToLower(strings.TrimSpace(req.Domain)))
	}

	rawToken, _ := crypto.RandomToken(32)
	expires := time.Now().UTC().Add(7 * 24 * time.Hour)
	_, err = tx.Exec(ctx, `
		INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, ip_address, user_agent, expires_at)
		VALUES ($1, $2, $3, TRUE, $4, $5, $6)
	`, userID, orgID, crypto.SHA256Hex(rawToken), r.RemoteAddr, r.UserAgent(), expires)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}

	if err := tx.Commit(ctx); err != nil {
		writeError(w, http.StatusInternalServerError, "commit failed")
		return
	}

	setSessionCookie(w, r, rawToken, expires)
	writeJSON(w, http.StatusCreated, map[string]any{
		"user":         map[string]any{"id": userID, "email": req.Email, "full_name": req.FullName},
		"organisation": map[string]any{"id": orgID, "name": req.OrgName, "slug": slug, "domain": req.Domain},
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
		TOTPCode string `json:"totp_code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	if !isValidEmail(req.Email) || req.Password == "" {
		writeError(w, http.StatusBadRequest, "valid email and password are required")
		return
	}
	if !s.checkLoginRateLimit("email:"+req.Email) {
		writeError(w, http.StatusTooManyRequests, "too many login attempts; please wait 15 minutes and try again")
		return
	}

	var userID, pwHash, fullName string
	var mfaEnabled bool
	var totpEnc *string
	err := s.pool.QueryRow(r.Context(), `
		SELECT id, password_hash, full_name, mfa_enabled, totp_secret_enc FROM users WHERE email = $1
	`, req.Email).Scan(&userID, &pwHash, &fullName, &mfaEnabled, &totpEnc)
	if err != nil || !crypto.VerifyPassword(req.Password, pwHash) {
