package server

import (
	"context"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/integrations"
	"chainmark/backend/internal/jobs"
)

const (
	tokenPurposePasswordReset = "password_reset"
	tokenPurposeEmailVerify   = "email_verify"
	passwordResetTTL          = time.Hour
	emailVerifyTTL            = 48 * time.Hour
)

// commonPasswords lists frequently breached passwords of 8+ characters. A
// password is also rejected when one of these is its base with digits or
// symbols stuck on the end ("Password2026!").
var commonPasswords = map[string]bool{
	"password": true, "passw0rd": true, "p@ssw0rd": true, "p@ssword": true, "password1": true,
	"password12": true, "password123": true, "12345678": true, "123456789": true, "1234567890": true,
	"0123456789": true, "87654321": true, "987654321": true, "11111111": true, "00000000": true,
	"12341234": true, "123123123": true, "11223344": true, "qwertyuiop": true, "qwerty123": true,
	"qwerty12": true, "qwertyui": true, "asdfghjkl": true, "asdfasdf": true, "zxcvbnm1": true,
	"1q2w3e4r": true, "1qaz2wsx": true, "zaq12wsx": true, "qweasdzxc": true, "123qweasd": true,
	"iloveyou": true, "sunshine": true, "princess": true, "football": true, "baseball": true,
	"basketball": true, "superman": true, "batman123": true, "trustno1": true, "letmein": true,
	"welcome": true, "changeme": true, "whatever": true, "starwars": true, "computer": true,
	"internet": true, "michael": true, "jennifer": true, "jordan23": true, "monkey": true,
	"dragon": true, "master": true, "shadow": true, "access": true, "admin": true,
	"administrator": true, "abc12345": true, "abcd1234": true, "abcdefgh": true, "secret": true,
	"default": true, "login": true, "hello123": true, "freedom": true, "chainmark": true,
	"security": true, "summer": true, "winter": true, "spring": true, "autumn": true,
	"qwerty": true, "testtest": true, "test1234": true, "google": true, "microsoft": true,
}

// validatePassword enforces length, rejects common passwords and passwords
// built from the email's local part, and requires some character variety.
func validatePassword(pw, email string) error {
	if len(pw) < 8 || len(pw) > 128 {
		return errors.New("password must be 8-128 characters")
	}
	lower := strings.ToLower(pw)
	base := strings.TrimRight(lower, "0123456789!@#$%^&*()_-+=.?~ ")
	if commonPasswords[lower] || (len(base) >= 4 && commonPasswords[base]) {
		return errors.New("that password is too common; choose something harder to guess")
	}
	if local, _, ok := strings.Cut(strings.ToLower(email), "@"); ok && len(local) >= 4 && strings.Contains(lower, local) {
		return errors.New("password must not contain your email name")
	}
	distinct := map[rune]bool{}
	for _, c := range pw {
		distinct[c] = true
	}
	if len(distinct) < 5 {
		return errors.New("password needs more variety; use at least 5 different characters")
	}
	return nil
}

// issueUserToken invalidates earlier unused tokens for the same purpose and
// returns a fresh raw token. Only its SHA-256 hash is stored.
func (s *Server) issueUserToken(ctx context.Context, userID, purpose string, ttl time.Duration) (string, error) {
	raw, err := crypto.RandomToken(32)
	if err != nil {
		return "", err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `UPDATE user_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, userID, purpose); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO user_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, $2, $3, $4)
	`, userID, purpose, crypto.SHA256Hex(raw), time.Now().UTC().Add(ttl)); err != nil {
		return "", err
	}
	return raw, tx.Commit(ctx)
}

func (s *Server) sendAccountEmail(ctx context.Context, to, subject, bodyHTML string) {
	if err := s.dispatcher.EnqueueOrRun(ctx, jobs.TaskSendEmail, "critical", integrations.EmailPayload{
		To: to, Subject: subject, HTML: bodyHTML,
	}); err != nil {
		slog.Error("account email failed", "subject", subject, "err", err)
	}
}

func (s *Server) sendVerificationEmail(ctx context.Context, userID, email, fullName string) {
	raw, err := s.issueUserToken(ctx, userID, tokenPurposeEmailVerify, emailVerifyTTL)
	if err != nil {
		slog.Error("issue email verification token", "err", err)
		return
	}
	link := s.cfg.AppURL + "/verify-email?token=" + url.QueryEscape(raw)
	if !s.cfg.EmailEnabled() {
		// Local development without RESEND_API_KEY: the operator's log is the only channel.
		slog.Info("email delivery disabled; verification link not emailed", "user_id", userID, "link", link)
		return
	}
	s.sendAccountEmail(ctx, email, "Confirm your Chainmark email address", fmt.Sprintf(
		"<p>Hi %s,</p><p>Confirm this address to finish setting up your Chainmark account:</p><p><a href=\"%s\">Confirm email address</a></p><p>The link expires in 48 hours. If you did not sign up, ignore this email.</p>",
		html.EscapeString(fullName), html.EscapeString(link)))
}

// handleForgotPassword always answers the same way, whether or not the email
// has an account, so it cannot be used to discover registered users.
func (s *Server) handleForgotPassword(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	email := strings.TrimSpace(strings.ToLower(req.Email))
	if !isValidEmail(email) {
		writeError(w, http.StatusBadRequest, "please enter a valid email address")
		return
	}
	generic := map[string]any{"ok": true, "message": "If an account exists for that email, a reset link is on its way."}
	if !s.checkRateLimit("pw-forgot-ip:"+clientIP(r), 10, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many reset requests; please try again later")
		return
	}
	if !s.checkRateLimit("pw-forgot:"+email, 3, time.Hour) {
		writeJSON(w, http.StatusOK, generic)
		return
	}
	var userID, fullName string
	if s.pool.QueryRow(r.Context(), `SELECT id, full_name FROM users WHERE email = $1`, email).Scan(&userID, &fullName) == nil {
		raw, err := s.issueUserToken(r.Context(), userID, tokenPurposePasswordReset, passwordResetTTL)
		if err != nil {
			slog.Error("issue password reset token", "err", err)
		} else {
			link := s.cfg.AppURL + "/reset-password?token=" + url.QueryEscape(raw)
			if s.cfg.EmailEnabled() {
				s.sendAccountEmail(r.Context(), email, "Reset your Chainmark password", fmt.Sprintf(
					"<p>Hi %s,</p><p>Someone asked to reset the password for this Chainmark account.</p><p><a href=\"%s\">Choose a new password</a></p><p>The link works once and expires in 1 hour. If this wasn't you, ignore this email; your password is unchanged.</p>",
					html.EscapeString(fullName), html.EscapeString(link)))
			} else {
				slog.Info("email delivery disabled; password reset link not emailed", "user_id", userID, "link", link)
			}
		}
	}
	writeJSON(w, http.StatusOK, generic)
}

// handleResetPassword sets a new password from a single-use token and signs the
// user out everywhere. Holding the emailed link also proves the address.
func (s *Server) handleResetPassword(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Token) == "" {
		writeError(w, http.StatusBadRequest, "token and password are required")
		return
	}
	if !s.checkRateLimit("pw-reset-ip:"+clientIP(r), 20, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many attempts; please try again later")
		return
	}
	ctx := r.Context()
	var tokenID, userID, email string
	err := s.pool.QueryRow(ctx, `
		SELECT t.id, t.user_id, u.email FROM user_tokens t JOIN users u ON u.id = t.user_id
		WHERE t.token_hash = $1 AND t.purpose = $2 AND t.used_at IS NULL AND t.expires_at > NOW()
	`, crypto.SHA256Hex(strings.TrimSpace(req.Token)), tokenPurposePasswordReset).Scan(&tokenID, &userID, &email)
	if err != nil {
		writeError(w, http.StatusBadRequest, "this reset link is invalid or has expired; request a new one")
		return
	}
	if err := validatePassword(req.Password, email); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	pwHash, err := crypto.HashPassword(req.Password)
	if err != nil {
		writeServerError(w, err, "password hashing failed")
		return
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE user_tokens SET used_at = NOW() WHERE id = $1 AND used_at IS NULL`, tokenID)
	if err != nil || tag.RowsAffected() != 1 {
		writeError(w, http.StatusBadRequest, "this reset link has already been used")
		return
	}
	if _, err := tx.Exec(ctx, `
		UPDATE users SET password_hash = $1, email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW() WHERE id = $2
	`, pwHash, userID); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if _, err := tx.Exec(ctx, `UPDATE user_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, userID, tokenPurposePasswordReset); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, userID); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.attachEmailInvites(ctx, userID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Password updated. Sign in with your new password."})
}

// attachEmailInvites gives a vendor the requests clients sent to its email
// address before it had an account. It runs once the address is confirmed:
// anyone can sign up with someone else's address, and that must not hand them
// that vendor's clients. Such a request points at a record only the client
// typed in. A request to a company that already has people is never moved, and
// of several requests from one client only the newest is.
func (s *Server) attachEmailInvites(ctx context.Context, userID string) {
	if _, err := s.pool.Exec(ctx, `
		WITH mine AS (
			SELECT o.id AS org_id, lower(u.email) AS email
			FROM users u
			JOIN org_memberships m ON m.user_id = u.id AND m.role IN ('owner', 'admin')
			JOIN organisations o ON o.id = m.org_id
			WHERE u.id = $1 AND u.email_verified_at IS NOT NULL
			  AND o.is_private_record = FALSE AND o.org_type IN ('supplier', 'both')
			ORDER BY m.created_at LIMIT 1
		), invites AS (
			SELECT DISTINCT ON (c.client_org_id) c.id, mine.org_id
			FROM connections c
			JOIN mine ON lower(c.invite_email) = mine.email
			WHERE c.mode = 'network_invited' AND c.product_id IS NULL
			  AND c.client_org_id <> mine.org_id
			  AND NOT EXISTS (SELECT 1 FROM org_memberships x WHERE x.org_id = c.supplier_org_id)
			  AND NOT EXISTS (
			      SELECT 1 FROM connections d
			      WHERE d.client_org_id = c.client_org_id AND d.supplier_org_id = mine.org_id AND d.product_id IS NULL
			  )
			ORDER BY c.client_org_id, c.invited_at DESC
		)
		UPDATE connections c SET supplier_org_id = invites.org_id, updated_at = NOW()
		FROM invites WHERE c.id = invites.id
	`, userID); err != nil {
		slog.Error("attach email invites", "user_id", userID, "err", err)
	}
}

func (s *Server) handleVerifyEmail(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Token) == "" {
		writeError(w, http.StatusBadRequest, "token is required")
		return
	}
	if !s.checkRateLimit("email-verify-ip:"+clientIP(r), 30, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many attempts; please try again later")
		return
	}
	var userID string
	err := s.pool.QueryRow(r.Context(), `
		UPDATE user_tokens SET used_at = NOW()
		WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > NOW()
		RETURNING user_id
	`, crypto.SHA256Hex(strings.TrimSpace(req.Token)), tokenPurposeEmailVerify).Scan(&userID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "this verification link is invalid or has expired; request a new one from your dashboard")
		return
	}
	if _, err := s.pool.Exec(r.Context(), `UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW() WHERE id = $1`, userID); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.attachEmailInvites(r.Context(), userID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "email_verified": true})
}

func (s *Server) handleResendVerification(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var verified bool
	if err := s.pool.QueryRow(r.Context(), `SELECT email_verified_at IS NOT NULL FROM users WHERE id = $1`, ac.UserID).Scan(&verified); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if verified {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "already_verified": true})
		return
	}
	if !s.checkRateLimit("email-resend:"+ac.UserID, 3, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "a verification email was sent recently; check your inbox or try again in an hour")
		return
	}
	s.sendVerificationEmail(r.Context(), ac.UserID, ac.Email, ac.FullName)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "email_delivery_enabled": s.cfg.EmailEnabled()})
}
