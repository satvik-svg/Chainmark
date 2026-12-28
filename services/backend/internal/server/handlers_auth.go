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
		Email         string `json:"email"`
		Password      string `json:"password"`
		FullName      string `json:"full_name"`
		OrgName       string `json:"org_name"`
		Domain        string `json:"domain"`
		OrgType       string `json:"org_type"`
		Industry      string `json:"industry"`
		VendorProfile struct {
			Description string `json:"description"`
			Category    string `json:"category"`
			Country     string `json:"country"`
			Size        string `json:"size_band"`
			Regions     string `json:"regions"`
		} `json:"vendor_profile"`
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
	vendor := req.OrgType == "supplier" || req.OrgType == "both"
	profile := req.VendorProfile
	if vendor {
		profile.Description = strings.TrimSpace(profile.Description)
		profile.Category = strings.TrimSpace(profile.Category)
		profile.Country = strings.TrimSpace(profile.Country)
		profile.Size = strings.TrimSpace(profile.Size)
		profile.Regions = strings.TrimSpace(profile.Regions)
		if profile.Description == "" || len(profile.Description) > 2000 || profile.Category == "" || profile.Country == "" || profile.Size == "" || profile.Regions == "" {
			writeError(w, 400, "Complete all five vendor profile fields. Keep the description under 2,000 bytes.")
			return
		}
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

	if vendor {
		_, err = tx.Exec(ctx, `INSERT INTO directory_listings
   (supplier_id,visibility,description,category,country,size_band,regions)
   VALUES($1,'private',$2,$3,$4,$5,$6)`, orgID, profile.Description, profile.Category, profile.Country, profile.Size, profile.Regions)
		if err != nil {
			writeServerError(w, err, "failed to create vendor profile")
			return
		}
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
	if !s.checkLoginRateLimit("email:" + req.Email) {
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
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}

	mfaVerified := !mfaEnabled
	if mfaEnabled && totpEnc != nil && req.TOTPCode != "" {
		secret, err := crypto.DecryptAESGCM(s.cfg.EncryptionKey, *totpEnc)
		if err == nil && totp.Validate(req.TOTPCode, secret) {
			mfaVerified = true
		} else {
			writeError(w, http.StatusUnauthorized, "invalid MFA code")
			return
		}
	}

	var activeOrgID string
	_ = s.pool.QueryRow(r.Context(), `SELECT org_id FROM org_memberships WHERE user_id = $1 ORDER BY created_at LIMIT 1`, userID).Scan(&activeOrgID)

	rawToken, _ := crypto.RandomToken(32)
	expires := time.Now().UTC().Add(7 * 24 * time.Hour)
	_, err = s.pool.Exec(r.Context(), `
		INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, ip_address, user_agent, expires_at)
		VALUES ($1, NULLIF($2, '')::uuid, $3, $4, $5, $6, $7)
	`, userID, activeOrgID, crypto.SHA256Hex(rawToken), mfaVerified, r.RemoteAddr, r.UserAgent(), expires)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}

	setSessionCookie(w, r, rawToken, expires)
	writeJSON(w, http.StatusOK, map[string]any{
		"user":          map[string]any{"id": userID, "email": req.Email, "full_name": fullName, "mfa_enabled": mfaEnabled},
		"mfa_required":  mfaEnabled && !mfaVerified,
		"active_org_id": activeOrgID,
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie("cm_session"); err == nil && c.Value != "" {
		_, _ = s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, crypto.SHA256Hex(c.Value))
	}
	if authHdr := r.Header.Get("Authorization"); strings.HasPrefix(authHdr, "Bearer ") {
		rawTok := strings.TrimSpace(strings.TrimPrefix(authHdr, "Bearer "))
		if rawTok != "" && !strings.HasPrefix(rawTok, "cm_") {
			_, _ = s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, crypto.SHA256Hex(rawTok))
		}
	}
	secure := r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
	http.SetCookie(w, &http.Cookie{Name: "cm_session", Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleGetSession(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var orgName, orgType, domain string
	var aiEnabled bool
	if ac.ActiveOrgID != "" {
		_ = s.pool.QueryRow(r.Context(), `
			SELECT name, org_type, COALESCE(primary_domain, ''), ai_enabled FROM organisations WHERE id = $1
		`, ac.ActiveOrgID).Scan(&orgName, &orgType, &domain, &aiEnabled)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user": map[string]any{
			"id":           ac.UserID,
			"email":        ac.Email,
			"full_name":    ac.FullName,
			"mfa_enabled":  ac.MFAEnabled,
			"mfa_verified": ac.MFAVerified,
		},
		"active_org": map[string]any{
			"id":         ac.ActiveOrgID,
			"name":       orgName,
			"org_type":   orgType,
			"domain":     domain,
			"ai_enabled": aiEnabled,
			"role":       ac.OrgRole,
		},
	})
}

func (s *Server) handleAvailableOrgs(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT o.id, o.name, o.slug, o.org_type, COALESCE(o.primary_domain, ''), m.role
		FROM org_memberships m
		JOIN organisations o ON o.id = m.org_id
		WHERE m.user_id = $1
		ORDER BY o.name
	`, ac.UserID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, slug, otype, domain, role string
		if rows.Scan(&id, &name, &slug, &otype, &domain, &role) == nil {
			out = append(out, map[string]any{
				"id": id, "name": name, "slug": slug, "org_type": otype, "domain": domain, "role": role,
				"is_active": id == ac.ActiveOrgID,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"organisations": out})
}

func (s *Server) handleSwitchOrg(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		OrgID string `json:"org_id"`
	}
	if err := decodeJSON(r, &req); err != nil || req.OrgID == "" {
		writeError(w, http.StatusBadRequest, "org_id is required")
		return
	}
	var exists bool
	_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM org_memberships WHERE user_id = $1 AND org_id = $2)`, ac.UserID, req.OrgID).Scan(&exists)
	if !exists {
		writeError(w, http.StatusForbidden, "you are not a member of that organisation")
		return
	}
	_, err := s.pool.Exec(r.Context(), `UPDATE sessions SET active_org_id = $1 WHERE id = $2`, req.OrgID, ac.SessionID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"active_org_id": req.OrgID})
}

func (s *Server) handleMFASetup(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	key, err := totp.Generate(totp.GenerateOpts{
		Issuer:      "Chainmark",
		AccountName: ac.Email,
	})
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	enc, err := crypto.EncryptAESGCM(s.cfg.EncryptionKey, key.Secret())
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	_, err = s.pool.Exec(r.Context(), `UPDATE users SET totp_secret_enc = $1 WHERE id = $2`, enc, ac.UserID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"secret":      key.Secret(),
		"otpauth_url": key.URL(),
	})
}

func (s *Server) handleMFAVerify(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Code string `json:"code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	var enc string
	if err := s.pool.QueryRow(r.Context(), `SELECT COALESCE(totp_secret_enc, '') FROM users WHERE id = $1`, ac.UserID).Scan(&enc); err != nil || enc == "" {
		writeError(w, http.StatusBadRequest, "MFA setup not initiated")
		return
	}
	secret, err := crypto.DecryptAESGCM(s.cfg.EncryptionKey, enc)
	if err != nil || !totp.Validate(req.Code, secret) {
		writeError(w, http.StatusUnauthorized, "invalid 6-digit TOTP code")
		return
	}
	_, _ = s.pool.Exec(r.Context(), `UPDATE users SET mfa_enabled = TRUE WHERE id = $1`, ac.UserID)
	_, _ = s.pool.Exec(r.Context(), `UPDATE sessions SET mfa_verified = TRUE WHERE id = $1`, ac.SessionID)
	s.auditLog(r, "auth.mfa_enabled", "user", ac.UserID, map[string]bool{"mfa_enabled": true})
	writeJSON(w, http.StatusOK, map[string]bool{"mfa_enabled": true})
}

func (s *Server) handleMFAChallenge(w http.ResponseWriter, r *http.Request) {
	s.handleMFAVerify(w, r)
}

func (s *Server) handleGetSSOConfig(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var provider, defaultRole, issuer, clientID string
	var enforced bool
	var domains []string
	err := s.pool.QueryRow(r.Context(), `
		SELECT provider, enforced, default_role, issuer_or_metadata, COALESCE(client_id, ''), allowed_domains
		FROM org_sso_configs WHERE org_id = $1
	`, ac.ActiveOrgID).Scan(&provider, &enforced, &defaultRole, &issuer, &clientID, &domains)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"configured": false})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"configured":         true,
		"provider":           provider,
		"enforced":           enforced,
		"default_role":       defaultRole,
		"issuer_or_metadata": issuer,
		"client_id":          clientID,
		"allowed_domains":    domains,
	})
}

func (s *Server) handleUpsertSSOConfig(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Provider         string   `json:"provider"`
		Enforced         bool     `json:"enforced"`
		DefaultRole      string   `json:"default_role"`
		IssuerOrMetadata string   `json:"issuer_or_metadata"`
		ClientID         string   `json:"client_id"`
		ClientSecret     string   `json:"client_secret"`
		AllowedDomains   []string `json:"allowed_domains"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Provider == "" {
		req.Provider = "oidc"
	}
	if req.Provider != "oidc" && req.Provider != "saml" {
		writeError(w, http.StatusBadRequest, "provider must be oidc or saml")
		return
	}
	if req.DefaultRole == "" {
		req.DefaultRole = "analyst"
	}
	if req.DefaultRole != "admin" && req.DefaultRole != "analyst" && req.DefaultRole != "viewer" {
		writeError(w, http.StatusBadRequest, "default_role must be admin, analyst, or viewer")
		return
	}
	if strings.TrimSpace(req.IssuerOrMetadata) == "" {
		writeError(w, http.StatusBadRequest, "issuer_or_metadata URL is required")
		return
	}
	if req.AllowedDomains == nil {
		req.AllowedDomains = []string{}
	}
	var secretEnc string
	if req.ClientSecret != "" {
		secretEnc, _ = crypto.EncryptAESGCM(s.cfg.EncryptionKey, req.ClientSecret)
	}
	_, err := s.pool.Exec(r.Context(), `
		INSERT INTO org_sso_configs (org_id, provider, enforced, default_role, issuer_or_metadata, client_id, client_secret_enc, allowed_domains, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, ''), $8, NOW())
		ON CONFLICT (org_id) DO UPDATE SET
			provider = EXCLUDED.provider,
			enforced = EXCLUDED.enforced,
			default_role = EXCLUDED.default_role,
			issuer_or_metadata = EXCLUDED.issuer_or_metadata,
			client_id = EXCLUDED.client_id,
			client_secret_enc = COALESCE(EXCLUDED.client_secret_enc, org_sso_configs.client_secret_enc),
			allowed_domains = EXCLUDED.allowed_domains,
			updated_at = NOW()
	`, ac.ActiveOrgID, req.Provider, req.Enforced, req.DefaultRole, strings.TrimSpace(req.IssuerOrMetadata), req.ClientID, secretEnc, req.AllowedDomains)
	if err != nil {
		writeServerError(w, err, "failed to save SSO configuration")
		return
	}
	s.auditLog(r, "sso.updated", "organisation", ac.ActiveOrgID, map[string]any{"provider": req.Provider, "enforced": req.Enforced})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListAPIKeys(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, name, key_prefix, scopes, last_used_at, created_at
		FROM api_keys WHERE org_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, prefix string
		var scopes []string
		var lastUsed *time.Time
		var createdAt time.Time
		if rows.Scan(&id, &name, &prefix, &scopes, &lastUsed, &createdAt) == nil {
			out = append(out, map[string]any{
				"id": id, "name": name, "key_prefix": prefix, "scopes": scopes, "last_used_at": lastUsed, "created_at": createdAt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"api_keys": out})
}

func (s *Server) handleCreateAPIKey(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name string `json:"name"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" || len(req.Name) > 80 {
		writeError(w, http.StatusBadRequest, "name (1-80 characters) is required")
		return
	}
	randPart, _ := crypto.RandomToken(24)
	fullKey := "cm_" + randPart
	prefix := fullKey[:11]
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO api_keys (org_id, name, key_prefix, key_hash, created_by)
		VALUES ($1, $2, $3, $4, NULLIF($5, '')::uuid) RETURNING id
	`, ac.ActiveOrgID, req.Name, prefix, crypto.SHA256Hex(fullKey), ac.UserID).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "api_key.created", "api_key", id, map[string]string{"name": req.Name, "prefix": prefix})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": req.Name, "key_prefix": prefix, "api_key": fullKey})
}

func (s *Server) handleRevokeAPIKey(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	_, err := s.pool.Exec(r.Context(), `UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND org_id = $2`, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "api_key.revoked", "api_key", id, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"revoked": true})
}
