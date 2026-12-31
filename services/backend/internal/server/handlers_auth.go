package server

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/pquerna/otp"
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
		InviteToken   string `json:"invite_token"`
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
	if !s.checkRateLimit("register:"+clientIP(r), 10, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many sign-ups from this network; please try again later")
		return
	}

	// If signing up via an invite link, check its purpose so:
	// - org_member joiners skip creating a stray personal workspace
	// - vendor_connect invitees can register without filling all 5 directory listing fields up front
	// A link that cannot be used stops here, before an account exists that would
	// belong to no organisation. max_uses = 0 means any number of people.
	var invitePurpose, inviteEmail string
	if tok := strings.TrimSpace(req.InviteToken); tok != "" {
		err := s.pool.QueryRow(r.Context(), `
			SELECT purpose, target_email FROM invite_links
			WHERE token_hash = $1
			  AND revoked_at IS NULL
			  AND expires_at > NOW()
			  AND (max_uses = 0 OR use_count < max_uses)
		`, crypto.SHA256Hex(tok)).Scan(&invitePurpose, &inviteEmail)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusGone, "This invite link can no longer be used. Ask for a new one.")
			return
		}
		if err != nil {
			writeServerError(w, err, "Could not check this invite link. Please try again.")
			return
		}
		if inviteEmail != "" && !strings.EqualFold(inviteEmail, req.Email) {
			writeError(w, http.StatusForbidden, fmt.Sprintf("This invite link was issued for %s. Please sign up with that email address.", inviteEmail))
			return
		}
	}
	skipPersonalOrg := invitePurpose == "org_member"
	skipVendorProfile := invitePurpose == "vendor_connect"

	if req.FullName == "" || len(req.FullName) > 120 {
		writeError(w, http.StatusBadRequest, "valid full_name (<=120) is required")
		return
	}
	if !skipPersonalOrg && (req.OrgName == "" || len(req.OrgName) > 120) {
		writeError(w, http.StatusBadRequest, "valid org_name (<=120) is required")
		return
	}
	if err := validatePassword(req.Password, req.Email); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.OrgType == "" {
		if skipVendorProfile {
			req.OrgType = "supplier"
		} else {
			req.OrgType = "both"
		}
	}
	if req.OrgType != "client" && req.OrgType != "supplier" && req.OrgType != "both" && req.OrgType != "federated_parent" {
		writeError(w, http.StatusBadRequest, "invalid org_type")
		return
	}
	vendor := !skipPersonalOrg && (req.OrgType == "supplier" || req.OrgType == "both")
	profile := req.VendorProfile
	if vendor {
		profile.Description = strings.TrimSpace(profile.Description)
		profile.Category = strings.TrimSpace(profile.Category)
		profile.Country = strings.TrimSpace(profile.Country)
		profile.Size = strings.TrimSpace(profile.Size)
		profile.Regions = strings.TrimSpace(profile.Regions)
		if !skipVendorProfile {
			if profile.Description == "" || len(profile.Description) > 2000 || profile.Category == "" || profile.Country == "" || profile.Size == "" || profile.Regions == "" {
				writeError(w, 400, "Complete all five vendor profile fields. Keep the description under 2,000 bytes.")
				return
			}
		} else if len(profile.Description) > 2000 {
			writeError(w, 400, "Keep the description under 2,000 bytes.")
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

	// The address is unverified until the user follows the emailed link.
	var userID string
	err = tx.QueryRow(ctx, `
		INSERT INTO users (email, password_hash, full_name, email_verified_at)
		VALUES ($1, $2, $3, NULL)
		RETURNING id
	`, req.Email, pwHash, req.FullName).Scan(&userID)
	if err != nil {
		writeError(w, http.StatusConflict, "an account with this email already exists")
		return
	}

	var orgID, slug string
	if !skipPersonalOrg {
		norm := normalizeOrgName(req.OrgName)
		slug = fmt.Sprintf("%s-%d", norm, time.Now().Unix()%100000)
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

		// Create default baseline policy with active framework rules and risk matrix config for new org
		var defPolicyID string
		_ = tx.QueryRow(ctx, `
			INSERT INTO policies (client_org_id, name, description, is_default)
			VALUES ($1, 'Standard Enterprise Policy', 'Default baseline requiring all core controls.', TRUE)
			RETURNING id
		`, orgID).Scan(&defPolicyID)
		if defPolicyID != "" {
			_, _ = tx.Exec(ctx, `
				INSERT INTO policy_rules (policy_id, control_id, is_required, threshold_json, severity)
				SELECT $1, c.id, TRUE, c.default_threshold_json, 'high'
				FROM controls c
				JOIN control_domains d ON d.id = c.domain_id
				JOIN framework_versions fv ON fv.id = d.framework_version_id
				WHERE fv.is_active = TRUE
				ON CONFLICT (policy_id, control_id) DO NOTHING
			`, defPolicyID)
		}
		_, _ = tx.Exec(ctx, `INSERT INTO risk_matrix_configs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID)

		// Automatically register primary domain as an active external asset for scanning
		if req.Domain != "" && !strings.Contains(req.Domain, "gmail.") && !strings.Contains(req.Domain, "yahoo.") {
			_, _ = tx.Exec(ctx, `
				INSERT INTO external_assets (supplier_org_id, asset_type, value, status, discovery_status)
				VALUES ($1, 'domain', $2, 'active', 'verified') ON CONFLICT DO NOTHING
			`, orgID, strings.ToLower(strings.TrimSpace(req.Domain)))
		}
	}

	rawToken, _ := crypto.RandomToken(32)
	expires := time.Now().UTC().Add(7 * 24 * time.Hour)
	_, err = tx.Exec(ctx, `
		INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, ip_address, user_agent, expires_at)
		VALUES ($1, NULLIF($2, '')::uuid, $3, TRUE, $4, $5, $6)
	`, userID, orgID, crypto.SHA256Hex(rawToken), r.RemoteAddr, r.UserAgent(), expires)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}

	if err := tx.Commit(ctx); err != nil {
		writeError(w, http.StatusInternalServerError, "commit failed")
		return
	}

	s.sendVerificationEmail(ctx, userID, req.Email, req.FullName)

	setSessionCookie(w, r, rawToken, expires)
	var orgResp any
	if orgID != "" {
		orgResp = map[string]any{"id": orgID, "name": req.OrgName, "slug": slug, "domain": req.Domain}
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"user":         map[string]any{"id": userID, "email": req.Email, "full_name": req.FullName, "email_verified": false},
		"organisation": orgResp,
	})
}

func (s *Server) handleGetPublicSession(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("cm_session")
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": false, "user": nil})
		return
	}
	var userID, email, fullName, orgName string
	err = s.pool.QueryRow(r.Context(), `
		SELECT u.id, u.email, u.full_name, COALESCE(o.name, '')
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		LEFT JOIN org_memberships m ON m.user_id = u.id AND m.org_id = s.active_org_id
		LEFT JOIN organisations o ON o.id = m.org_id
		WHERE s.token_hash = $1 AND s.expires_at > NOW()
	`, crypto.SHA256Hex(cookie.Value)).Scan(&userID, &email, &fullName, &orgName)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": false, "user": nil})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated": true,
		"user":          map[string]any{"id": userID, "email": email, "full_name": fullName},
		"org_name":      orgName,
	})
}

func (s *Server) handleUpdateAccount(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		FullName        *string `json:"full_name"`
		CurrentPassword string  `json:"current_password"`
		NewPassword     string  `json:"new_password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload.")
		return
	}
	if req.FullName != nil {
		name := strings.TrimSpace(*req.FullName)
		if name == "" || len(name) > 120 {
			writeError(w, http.StatusBadRequest, "Full name must be between 1 and 120 characters.")
			return
		}
		req.FullName = &name
	}
	// Everything is checked before anything is saved, so a wrong password does
	// not leave half of the form saved.
	var newHash *string
	if req.NewPassword != "" {
		if req.CurrentPassword == "" {
			writeError(w, http.StatusBadRequest, "Enter your current password to set a new password.")
			return
		}
		if !s.checkRateLimit("pw-change:"+ac.UserID, 10, 15*time.Minute) {
			writeError(w, http.StatusTooManyRequests, "Too many attempts. Wait 15 minutes and try again.")
			return
		}
		var pwHash, email string
		if err := s.pool.QueryRow(r.Context(), `SELECT password_hash, email FROM users WHERE id = $1`, ac.UserID).Scan(&pwHash, &email); err != nil {
			writeError(w, http.StatusNotFound, "Account not found.")
			return
		}
		if !crypto.VerifyPassword(req.CurrentPassword, pwHash) {
			writeError(w, http.StatusUnauthorized, "Current password is incorrect.")
			return
		}
		if err := validatePassword(req.NewPassword, email); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		hash, err := crypto.HashPassword(req.NewPassword)
		if err != nil {
			writeServerError(w, err, "Could not update password.")
			return
		}
		newHash = &hash
	}
	if _, err := s.pool.Exec(r.Context(), `
		UPDATE users SET full_name = COALESCE($1, full_name), password_hash = COALESCE($2, password_hash), updated_at = NOW() WHERE id = $3
	`, req.FullName, newHash, ac.UserID); err != nil {
		writeServerError(w, err, "Could not save your account. Please try again.")
		return
	}
	if newHash != nil {
		// Whoever knew the old password is signed out; this device stays.
		if _, err := s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, ac.UserID, ac.SessionID); err != nil {
			writeServerError(w, err, "Your password was changed, but other devices could not be signed out.")
			return
		}
		s.auditLog(r, "auth.password_changed", "user", ac.UserID, nil)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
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

	// Resolved before the lookup, so the one-off cost of creating it never
	// depends on whether the account exists.
	dummyHash := s.dummyPasswordHash()

	var userID, pwHash, fullName string
	var mfaEnabled, emailVerified, dbPlatformAdmin bool
	var totpEnc *string
	err := s.pool.QueryRow(r.Context(), `
		SELECT id, password_hash, full_name, mfa_enabled, totp_secret_enc, email_verified_at IS NOT NULL, is_platform_admin
		FROM users WHERE email = $1
	`, req.Email).Scan(&userID, &pwHash, &fullName, &mfaEnabled, &totpEnc, &emailVerified, &dbPlatformAdmin)
	if err != nil {
		// Spend the same hashing time as a real check so response timing does
		// not reveal which emails have accounts.
		_ = crypto.VerifyPassword(req.Password, dummyHash)
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}
	if !crypto.VerifyPassword(req.Password, pwHash) {
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}

	// With MFA on, no session exists until the second factor is proven.
	if mfaEnabled {
		code := strings.TrimSpace(req.TOTPCode)
		if code == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "Enter the 6-digit code from your authenticator app.", "mfa_required": true})
			return
		}
		if totpEnc == nil || *totpEnc == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "MFA is enabled but no authenticator is registered. Contact support.", "mfa_required": true})
			return
		}
		secret, err := crypto.DecryptAESGCM(s.cfg.EncryptionKey, *totpEnc)
		if err != nil || !s.consumeTOTP(r.Context(), userID, secret, code) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "That code is wrong or was already used. Try the next one.", "mfa_required": true})
			return
		}
	}

	var activeOrgID string
	_ = s.pool.QueryRow(r.Context(), `SELECT org_id FROM org_memberships WHERE user_id = $1 ORDER BY created_at LIMIT 1`, userID).Scan(&activeOrgID)

	rawToken, _ := crypto.RandomToken(32)
	expires := time.Now().UTC().Add(7 * 24 * time.Hour)
	_, err = s.pool.Exec(r.Context(), `
		INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, ip_address, user_agent, expires_at)
		VALUES ($1, NULLIF($2, '')::uuid, $3, TRUE, $4, $5, $6)
	`, userID, activeOrgID, crypto.SHA256Hex(rawToken), r.RemoteAddr, r.UserAgent(), expires)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}

	setSessionCookie(w, r, rawToken, expires)
	isAdmin := dbPlatformAdmin || s.cfg.IsPlatformAdmin(req.Email)
	writeJSON(w, http.StatusOK, map[string]any{
		"user": map[string]any{
			"id":                userID,
			"email":             req.Email,
			"full_name":         fullName,
			"mfa_enabled":       mfaEnabled,
			"email_verified":    emailVerified,
			"is_platform_admin": isAdmin,
		},
		"mfa_required":  false,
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
	emailVerified := true // API keys have no user, so there is no address to confirm.
	_ = s.pool.QueryRow(r.Context(), `
		SELECT COALESCE(o.name, ''), COALESCE(o.org_type, ''), COALESCE(o.primary_domain, ''), COALESCE(o.ai_enabled, FALSE),
		       $2 = '' OR u.email_verified_at IS NOT NULL
		FROM (SELECT 1) one
		LEFT JOIN organisations o ON o.id = NULLIF($1, '')::uuid
		LEFT JOIN users u ON u.id = NULLIF($2, '')::uuid
	`, ac.ActiveOrgID, ac.UserID).Scan(&orgName, &orgType, &domain, &aiEnabled, &emailVerified)
	writeJSON(w, http.StatusOK, map[string]any{
		"user": map[string]any{
			"id":                ac.UserID,
			"email":             ac.Email,
			"full_name":         ac.FullName,
			"mfa_enabled":       ac.MFAEnabled,
			"mfa_verified":      ac.MFAVerified,
			"email_verified":    emailVerified,
			"is_platform_admin": ac.IsPlatformAdmin,
		},
		"mfa_required":           ac.MFAEnabled && !ac.MFAVerified,
		"email_delivery_enabled": s.cfg.EmailEnabled(),
		"via_api_key":            ac.ViaAPIKey,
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

// handleAvailableOrgs lists the caller's organisations. parent_org_id names the
// federated parent of a subsidiary so the switcher can nest it, and is set only
// when the caller also belongs to that parent: it never reveals an organisation
// the caller cannot already see.
func (s *Server) handleAvailableOrgs(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT o.id, o.name, o.slug, o.org_type, COALESCE(o.primary_domain, ''), m.role,
		       COALESCE((
		           SELECT f.parent_org_id::text
		           FROM federated_sub_entities f
		           JOIN org_memberships pm ON pm.org_id = f.parent_org_id AND pm.user_id = $1
		           WHERE f.child_org_id = o.id
		           ORDER BY f.created_at, f.parent_org_id
		           LIMIT 1
		       ), '') AS parent_org_id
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
		var id, name, slug, otype, domain, role, parentID string
		if rows.Scan(&id, &name, &slug, &otype, &domain, &role, &parentID) == nil {
			out = append(out, map[string]any{
				"id": id, "name": name, "slug": slug, "org_type": otype, "domain": domain, "role": role,
				"is_active": id == ac.ActiveOrgID, "parent_org_id": parentID,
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
	if !isValidUUID(req.OrgID) {
		writeError(w, http.StatusBadRequest, "invalid org_id")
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

// consumeTOTP accepts a 6-digit code for the current 30-second step or one step
// either side, and records the step so the same code cannot be replayed.
func (s *Server) consumeTOTP(ctx context.Context, userID, secret, code string) bool {
	return s.consumeTOTPStep(ctx, userID, secret, code, true)
}

// consumeTOTPStep checks a code. With strict, the step must be newer than the
// last accepted one; without it (activating a brand-new secret) the same step is
// allowed, so the user can confirm right after entering a code from the old app.
func (s *Server) consumeTOTPStep(ctx context.Context, userID, secret, code string, strict bool) bool {
	code = strings.TrimSpace(code)
	if len(code) != 6 || secret == "" {
		return false
	}
	opts := totp.ValidateOpts{Period: 30, Digits: otp.DigitsSix, Algorithm: otp.AlgorithmSHA1}
	now := time.Now().UTC()
	for _, skew := range []int64{0, -1, 1} {
		t := now.Add(time.Duration(skew*30) * time.Second)
		expected, err := totp.GenerateCodeCustom(secret, t, opts)
		if err != nil {
			return false
		}
		if subtle.ConstantTimeCompare([]byte(expected), []byte(code)) == 1 {
			step := t.Unix() / 30
			query := `UPDATE users SET totp_last_step = $1 WHERE id = $2 AND totp_last_step < $1`
			if !strict {
				query = `UPDATE users SET totp_last_step = $1 WHERE id = $2 AND totp_last_step <= $1`
			}
			tag, err := s.pool.Exec(ctx, query, step, userID)
			return err == nil && tag.RowsAffected() == 1
		}
	}
	return false
}

// handleMFASetup creates a new authenticator secret. It stays pending, and the
// active secret (if any) keeps working, until handleMFAVerify proves the user
// holds the new one. Replacing an active authenticator needs a current code.
func (s *Server) handleMFASetup(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		CurrentCode string `json:"current_code"`
	}
	_ = decodeJSON(r, &req)
	if !s.checkRateLimit("mfa-setup:"+ac.UserID, 10, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many MFA setup attempts; please try again later")
		return
	}
	if ac.MFAEnabled {
		var activeEnc string
		_ = s.pool.QueryRow(r.Context(), `SELECT COALESCE(totp_secret_enc, '') FROM users WHERE id = $1`, ac.UserID).Scan(&activeEnc)
		secret, err := crypto.DecryptAESGCM(s.cfg.EncryptionKey, activeEnc)
		if req.CurrentCode == "" || err != nil || !s.consumeTOTP(r.Context(), ac.UserID, secret, req.CurrentCode) {
			writeError(w, http.StatusForbidden, "enter a current code from your existing authenticator to replace it")
			return
		}
	}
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
	_, err = s.pool.Exec(r.Context(), `UPDATE users SET totp_pending_secret_enc = $1 WHERE id = $2`, enc, ac.UserID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"secret":      key.Secret(),
		"otpauth_url": key.URL(),
	})
}

// handleMFAVerify activates the pending authenticator, signs out every other
// session of the user, and marks this session as verified.
func (s *Server) handleMFAVerify(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Code string `json:"code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if !s.checkRateLimit("mfa-verify:"+ac.UserID, 10, 15*time.Minute) {
		writeError(w, http.StatusTooManyRequests, "too many MFA attempts; please wait 15 minutes")
		return
	}
	var pending string
	if err := s.pool.QueryRow(r.Context(), `SELECT COALESCE(totp_pending_secret_enc, '') FROM users WHERE id = $1`, ac.UserID).Scan(&pending); err != nil || pending == "" {
		writeError(w, http.StatusBadRequest, "MFA setup not initiated")
		return
	}
	secret, err := crypto.DecryptAESGCM(s.cfg.EncryptionKey, pending)
	if err != nil || !s.consumeTOTPStep(r.Context(), ac.UserID, secret, req.Code, false) {
		writeError(w, http.StatusUnauthorized, "invalid 6-digit TOTP code")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer tx.Rollback(r.Context())
	tag, err := tx.Exec(r.Context(), `
		UPDATE users SET totp_secret_enc = totp_pending_secret_enc, totp_pending_secret_enc = NULL, mfa_enabled = TRUE, updated_at = NOW()
		WHERE id = $1 AND totp_pending_secret_enc = $2
	`, ac.UserID, pending)
	if err != nil || tag.RowsAffected() != 1 {
		writeError(w, http.StatusConflict, "MFA setup changed; start again")
		return
	}
	if _, err := tx.Exec(r.Context(), `UPDATE sessions SET mfa_verified = TRUE WHERE id = $1`, ac.SessionID); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	// Any other session predates the second factor, so end it.
	if _, err := tx.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, ac.UserID, ac.SessionID); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "auth.mfa_enabled", "user", ac.UserID, map[string]bool{"mfa_enabled": true})
	writeJSON(w, http.StatusOK, map[string]bool{"mfa_enabled": true})
}

// handleMFAChallenge completes the second factor for a session that was created
// before MFA was enforced at login.
func (s *Server) handleMFAChallenge(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Code string `json:"code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if !ac.MFAEnabled {
		writeError(w, http.StatusBadRequest, "MFA is not enabled for this account")
		return
	}
	if !s.checkRateLimit("mfa-challenge:"+ac.UserID, 10, 15*time.Minute) {
		writeError(w, http.StatusTooManyRequests, "too many MFA attempts; please wait 15 minutes")
		return
	}
	var enc string
	_ = s.pool.QueryRow(r.Context(), `SELECT COALESCE(totp_secret_enc, '') FROM users WHERE id = $1`, ac.UserID).Scan(&enc)
	secret, err := crypto.DecryptAESGCM(s.cfg.EncryptionKey, enc)
	if enc == "" || err != nil || !s.consumeTOTP(r.Context(), ac.UserID, secret, req.Code) {
		writeError(w, http.StatusUnauthorized, "invalid 6-digit TOTP code")
		return
	}
	if _, err := s.pool.Exec(r.Context(), `UPDATE sessions SET mfa_verified = TRUE WHERE id = $1`, ac.SessionID); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "auth.mfa_challenge_passed", "user", ac.UserID, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"mfa_verified": true})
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
	if !requireAdmin(w, ac, "change single sign-on settings") {
		return
	}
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
		SELECT k.id, k.name, k.key_prefix, k.role, k.scopes, k.last_used_at, k.created_at,
		       COALESCE(k.created_by::text, ''), COALESCE(u.full_name, '')
		FROM api_keys k
		LEFT JOIN users u ON u.id = k.created_by
		WHERE k.org_id = $1 AND k.revoked_at IS NULL ORDER BY k.created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, prefix, role, createdBy, createdByName string
		var scopes []string
		var lastUsed *time.Time
		var createdAt time.Time
		if rows.Scan(&id, &name, &prefix, &role, &scopes, &lastUsed, &createdAt, &createdBy, &createdByName) == nil {
			out = append(out, map[string]any{
				"id": id, "name": name, "key_prefix": prefix, "role": role, "scopes": scopes,
				"last_used_at": lastUsed, "created_at": createdAt,
				"created_by_name": createdByName, "created_by_me": createdBy != "" && createdBy == ac.UserID,
				"can_revoke": isAdminRole(ac.OrgRole) || (createdBy != "" && createdBy == ac.UserID),
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"api_keys": out})
}

// handleCreateAPIKey mints a key whose role can never exceed the caller's own.
func (s *Server) handleCreateAPIKey(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name string `json:"name"`
		Role string `json:"role"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" || len(req.Name) > 80 {
		writeError(w, http.StatusBadRequest, "name (1-80 characters) is required")
		return
	}
	if req.Role == "" {
		req.Role = "analyst"
		if roleRank(ac.OrgRole) < roleRank("analyst") {
			req.Role = "viewer"
		}
	}
	if req.Role != "admin" && req.Role != "analyst" && req.Role != "viewer" {
		writeError(w, http.StatusBadRequest, "role must be admin, analyst, or viewer")
		return
	}
	if roleRank(req.Role) > roleRank(ac.OrgRole) {
		writeError(w, http.StatusForbidden, "you cannot mint an API key with more access than your own role")
		return
	}
	randPart, _ := crypto.RandomToken(24)
	fullKey := "cm_" + randPart
	prefix := fullKey[:11]
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO api_keys (org_id, name, key_prefix, key_hash, created_by, role)
		VALUES ($1, $2, $3, $4, NULLIF($5, '')::uuid, $6) RETURNING id
	`, ac.ActiveOrgID, strings.TrimSpace(req.Name), prefix, crypto.SHA256Hex(fullKey), ac.UserID, req.Role).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "api_key.created", "api_key", id, map[string]string{"name": req.Name, "prefix": prefix, "role": req.Role})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": req.Name, "key_prefix": prefix, "role": req.Role, "api_key": fullKey})
}

// handleRevokeAPIKey lets owners and admins revoke any key in the organisation,
// and anyone else revoke only keys they minted.
func (s *Server) handleRevokeAPIKey(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid API key id")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE api_keys SET revoked_at = NOW()
		WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL AND ($3 OR created_by = NULLIF($4, '')::uuid)
	`, id, ac.ActiveOrgID, isAdminRole(ac.OrgRole), ac.UserID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "API key not found, already revoked, or not yours to revoke")
		return
	}
	s.auditLog(r, "api_key.revoked", "api_key", id, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"revoked": true})
}
