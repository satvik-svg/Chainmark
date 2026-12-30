package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/crypto"
)

func (s *Server) requirePlatformAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ac := getAuth(r)
		if ac == nil || !ac.IsPlatformAdmin || ac.ViaAPIKey {
			writeError(w, http.StatusForbidden, "platform admin access required")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleAdminOverview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var totalOrgs, privateOrgs, totalUsers, activeConns, globalThreats, openRisks, pendingMerges, adminCount int
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM organisations WHERE is_private_record = FALSE`).Scan(&totalOrgs)
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM organisations WHERE is_private_record = TRUE`).Scan(&privateOrgs)
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&totalUsers)
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM connections WHERE mode = 'network_connected'`).Scan(&activeConns)
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM emerging_threats WHERE created_by_org_id IS NULL`).Scan(&globalThreats)
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM risks WHERE status = 'open'`).Scan(&openRisks)
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM merge_requests WHERE status = 'pending'`).Scan(&pendingMerges)
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM users WHERE is_platform_admin = TRUE`).Scan(&adminCount)

	writeJSON(w, http.StatusOK, map[string]any{
		"metrics": map[string]int{
			"network_orgs":       totalOrgs,
			"private_orgs":       privateOrgs,
			"total_users":        totalUsers,
			"active_connections": activeConns,
			"global_threats":     globalThreats,
			"open_risks":         openRisks,
			"pending_merges":     pendingMerges,
			"platform_admins":    adminCount,
		},
	})
}

func (s *Server) handleAdminListOrgs(w http.ResponseWriter, r *http.Request) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	rows, err := s.pool.Query(r.Context(), `
		SELECT o.id, o.name, COALESCE(o.primary_domain, ''), o.org_type, o.industry,
		       o.is_verified_client, o.ai_enabled, o.created_at,
		       (SELECT count(*) FROM org_memberships m WHERE m.org_id = o.id) AS member_count,
		       (SELECT count(*) FROM connections c WHERE (c.client_org_id = o.id OR c.supplier_org_id = o.id) AND c.mode = 'network_connected') AS connection_count
		FROM organisations o
		WHERE o.is_private_record = FALSE
		  AND ($1 = '' OR lower(o.name) LIKE '%' || $1 || '%' OR lower(COALESCE(o.primary_domain, '')) LIKE '%' || $1 || '%')
		ORDER BY o.created_at DESC
		LIMIT 200
	`, q)
	if err != nil {
		writeServerError(w, err, "failed to load organisations")
		return
	}
	defer rows.Close()

	orgs := []map[string]any{}
	for rows.Next() {
		var id, name, domain, orgType, industry string
		var verified, aiEnabled bool
		var createdAt time.Time
		var members, conns int
		if rows.Scan(&id, &name, &domain, &orgType, &industry, &verified, &aiEnabled, &createdAt, &members, &conns) == nil {
			orgs = append(orgs, map[string]any{
				"id":                 id,
				"name":               name,
				"primary_domain":     domain,
				"org_type":           orgType,
				"industry":           industry,
				"is_verified_client": verified,
				"ai_enabled":         aiEnabled,
				"created_at":         createdAt,
				"member_count":       members,
				"connection_count":   conns,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"organisations": orgs})
}

func (s *Server) handleAdminUpdateOrg(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "id")
	if !isValidUUID(orgID) {
		writeError(w, http.StatusBadRequest, "invalid organisation id")
		return
	}
	var req struct {
		IsVerifiedClient *bool `json:"is_verified_client"`
		AIEnabled        *bool `json:"ai_enabled"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.IsVerifiedClient == nil && req.AIEnabled == nil {
		writeError(w, http.StatusBadRequest, "no fields to update")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE organisations
		SET is_verified_client = COALESCE($2, is_verified_client),
		    ai_enabled = COALESCE($3, ai_enabled),
		    updated_at = NOW()
		WHERE id = $1 AND is_private_record = FALSE
	`, orgID, req.IsVerifiedClient, req.AIEnabled)
	if err != nil {
		writeServerError(w, err, "failed to update organisation")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "organisation not found")
		return
	}
	s.auditLog(r, "admin.org.updated", "organisation", orgID, req)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminListThreats(w http.ResponseWriter, r *http.Request) {
	rows, err := s.pool.Query(r.Context(), `
		SELECT t.id, t.title, t.cve_ids, t.severity, t.description, t.published_at,
		       (t.created_by_org_id IS NULL) AS is_global,
		       COALESCE(po.name, 'Chainmark Security') AS publisher_name,
		       (SELECT count(*) FROM emerging_threat_responses r2 WHERE r2.threat_id = t.id AND r2.status = 'affected') AS affected_count,
		       (SELECT count(*) FROM emerging_threat_responses r2 WHERE r2.threat_id = t.id AND r2.status = 'investigating') AS investigating_count,
		       (SELECT count(*) FROM emerging_threat_responses r2 WHERE r2.threat_id = t.id AND r2.status = 'fixed') AS fixed_count,
		       (SELECT count(*) FROM emerging_threat_responses r2 WHERE r2.threat_id = t.id AND r2.status = 'not_affected') AS not_affected_count
		FROM emerging_threats t
		LEFT JOIN organisations po ON po.id = t.created_by_org_id
		ORDER BY t.published_at DESC
		LIMIT 100
	`)
	if err != nil {
		writeServerError(w, err, "failed to load threats")
		return
	}
	defer rows.Close()

	out := []map[string]any{}
	for rows.Next() {
		var id, title, sev, desc, pubName string
		var cves []string
		var ts time.Time
		var isGlobal bool
		var aff, inv, fix, na int
		if rows.Scan(&id, &title, &cves, &sev, &desc, &ts, &isGlobal, &pubName, &aff, &inv, &fix, &na) == nil {
			out = append(out, map[string]any{
				"id":                  id,
				"title":               title,
				"cve_ids":             cves,
				"severity":            sev,
				"description":         desc,
				"published_at":        ts,
				"is_global":           isGlobal,
				"publisher_name":      pubName,
				"affected_count":      aff,
				"investigating_count": inv,
				"fixed_count":         fix,
				"not_affected_count":  na,
				"total_responses":     aff + inv + fix + na,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"threats": out})
}

func (s *Server) handleAdminPublishGlobalThreat(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Title       string   `json:"title"`
		CVEIDs      []string `json:"cve_ids"`
		Severity    string   `json:"severity"`
		Description string   `json:"description"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.Description) == "" {
		writeError(w, http.StatusBadRequest, "title and description are required")
		return
	}
	if req.CVEIDs == nil {
		req.CVEIDs = []string{}
	}
	if req.Severity == "" {
		req.Severity = "critical"
	}
	if req.Severity != "critical" && req.Severity != "high" && req.Severity != "medium" && req.Severity != "low" {
		writeError(w, http.StatusBadRequest, "invalid severity")
		return
	}
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO emerging_threats (created_by_org_id, title, cve_ids, severity, description)
		VALUES (NULL, $1, $2, $3, $4) RETURNING id
	`, strings.TrimSpace(req.Title), req.CVEIDs, req.Severity, strings.TrimSpace(req.Description)).Scan(&id)
	if err != nil {
		writeServerError(w, err, "failed to publish global threat")
		return
	}
	s.auditLog(r, "admin.threat.published", "emerging_threat", id, map[string]any{"title": req.Title, "severity": req.Severity, "scope": "global"})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "scope": "global"})
}

func (s *Server) handleAdminDeleteThreat(w http.ResponseWriter, r *http.Request) {
	threatID := chi.URLParam(r, "id")
	if !isValidUUID(threatID) {
		writeError(w, http.StatusBadRequest, "invalid threat id")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `DELETE FROM emerging_threats WHERE id = $1`, threatID)
	if err != nil {
		writeServerError(w, err, "failed to remove threat")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "threat not found")
		return
	}
	s.auditLog(r, "admin.threat.deleted", "emerging_threat", threatID, nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) primaryAdminID(ctx context.Context) string {
	var id string
	_ = s.pool.QueryRow(ctx, `
		SELECT id FROM users
		WHERE is_platform_admin = TRUE OR lower(email) = ANY($1)
		ORDER BY CASE WHEN lower(email) = 'admin@chainmark.io' THEN 0 ELSE 1 END, created_at ASC
		LIMIT 1
	`, s.cfg.PlatformAdminEmails).Scan(&id)
	return id
}

func (s *Server) handleAdminListAdmins(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	primaryID := s.primaryAdminID(r.Context())
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, email, full_name, mfa_enabled, is_platform_admin, created_at
		FROM users
		WHERE is_platform_admin = TRUE OR lower(email) = ANY($1)
		ORDER BY created_at ASC
	`, s.cfg.PlatformAdminEmails)
	if err != nil {
		writeServerError(w, err, "failed to load platform admins")
		return
	}
	defer rows.Close()

	admins := []map[string]any{}
	for rows.Next() {
		var id, email, fullName string
		var mfa, dbAdmin bool
		var createdAt time.Time
		if rows.Scan(&id, &email, &fullName, &mfa, &dbAdmin, &createdAt) == nil {
			envAdmin := s.cfg.IsPlatformAdmin(email)
			admins = append(admins, map[string]any{
				"id":          id,
				"email":       email,
				"full_name":   fullName,
				"mfa_enabled": mfa,
				"via_env":     envAdmin,
				"via_db":      dbAdmin,
				"is_primary":  id == primaryID,
				"is_self":     id == ac.UserID,
				"created_at":  createdAt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"admins": admins})
}

func (s *Server) handleAdminCreateOrPromoteAdmin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		FullName string `json:"full_name"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !isValidEmail(email) {
		writeError(w, http.StatusBadRequest, "valid email address is required")
		return
	}

	var existingID string
	err := s.pool.QueryRow(r.Context(), `SELECT id FROM users WHERE lower(email) = $1`, email).Scan(&existingID)
	if err == nil && existingID != "" {
		if _, err := s.pool.Exec(r.Context(), `UPDATE users SET is_platform_admin = TRUE, updated_at = NOW() WHERE id = $1`, existingID); err != nil {
			writeServerError(w, err, "failed to promote admin")
			return
		}
		s.auditLog(r, "admin.user.promoted", "user", existingID, map[string]any{"email": email})
		writeJSON(w, http.StatusOK, map[string]any{"id": existingID, "email": email, "status": "promoted"})
		return
	}

	// Create a brand new platform admin user
	fullName := strings.TrimSpace(req.FullName)
	if fullName == "" {
		fullName = "Platform Admin"
	}
	if len(req.Password) < 10 {
		writeError(w, http.StatusBadRequest, "password must be at least 10 characters for a new admin account")
		return
	}
	pwHash, err := crypto.HashPassword(req.Password)
	if err != nil {
		writeServerError(w, err, "failed to hash password")
		return
	}
	var newID string
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO users (email, password_hash, full_name, email_verified_at, is_platform_admin)
		VALUES ($1, $2, $3, NOW(), TRUE)
		RETURNING id
	`, email, pwHash, fullName).Scan(&newID)
	if err != nil {
		writeServerError(w, err, "failed to create admin account")
		return
	}
	s.auditLog(r, "admin.user.created", "user", newID, map[string]any{"email": email, "full_name": fullName})
	writeJSON(w, http.StatusCreated, map[string]any{"id": newID, "email": email, "full_name": fullName, "status": "created"})
}

func (s *Server) handleAdminRevokeAdmin(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	targetID := chi.URLParam(r, "id")
	if !isValidUUID(targetID) {
		writeError(w, http.StatusBadRequest, "invalid user id")
		return
	}
	if targetID == ac.UserID {
		writeError(w, http.StatusBadRequest, "you cannot revoke your own platform admin access")
		return
	}
	var targetEmail string
	var isCurrentlyAdmin bool
	if err := s.pool.QueryRow(r.Context(), `SELECT email, is_platform_admin FROM users WHERE id = $1`, targetID).Scan(&targetEmail, &isCurrentlyAdmin); err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if s.cfg.IsPlatformAdmin(targetEmail) {
		writeError(w, http.StatusBadRequest, "this admin is configured via PLATFORM_ADMIN_EMAILS environment variable")
		return
	}
	if targetID == s.primaryAdminID(r.Context()) || strings.EqualFold(targetEmail, "admin@chainmark.io") {
		writeError(w, http.StatusForbidden, "the primary platform admin cannot be revoked")
		return
	}
	if !isCurrentlyAdmin {
		writeError(w, http.StatusNotFound, "user is not a platform admin")
		return
	}
	if _, err := s.pool.Exec(r.Context(), `UPDATE users SET is_platform_admin = FALSE, updated_at = NOW() WHERE id = $1`, targetID); err != nil {
		writeServerError(w, err, "failed to revoke admin access")
		return
	}
	s.auditLog(r, "admin.user.revoked", "user", targetID, map[string]any{"email": targetEmail})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminAuditLogs(w http.ResponseWriter, r *http.Request) {
	rows, err := s.pool.Query(r.Context(), `
		SELECT a.id, COALESCE(o.name, 'Platform'), COALESCE(a.actor_label, ''), a.action,
		       COALESCE(a.resource_type, ''), COALESCE(a.resource_id::text, ''),
		       COALESCE(a.metadata_json::text, '{}'), a.created_at
		FROM audit_logs a
		LEFT JOIN organisations o ON o.id = a.org_id
		ORDER BY a.created_at DESC
		LIMIT 100
	`)
	if err != nil {
		writeServerError(w, err, "failed to load platform audit logs")
		return
	}
	defer rows.Close()

	logs := []map[string]any{}
	for rows.Next() {
		var id, orgName, actor, action, resType, resID, metaRaw string
		var ts time.Time
		if rows.Scan(&id, &orgName, &actor, &action, &resType, &resID, &metaRaw, &ts) == nil {
			detail := resType
			if resID != "" {
				if len(resID) > 8 {
					detail = resType + " " + resID[:8]
				} else {
					detail = resType + " " + resID
				}
			}
			var meta map[string]any
			if json.Unmarshal([]byte(metaRaw), &meta) == nil && len(meta) > 0 {
				if title, ok := meta["title"].(string); ok && title != "" {
					detail = title
				} else if email, ok := meta["email"].(string); ok && email != "" {
					detail = email
				} else if name, ok := meta["supplier_name"].(string); ok && name != "" {
					detail = name
				} else if name, ok := meta["name"].(string); ok && name != "" {
					detail = name
				}
			}
			logs = append(logs, map[string]any{
				"id":            id,
				"org_name":      orgName,
				"actor_label":   actor,
				"action":        action,
				"resource_type": resType,
				"resource_id":   resID,
				"detail":        detail,
				"created_at":    ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"audit_logs": logs})
}
