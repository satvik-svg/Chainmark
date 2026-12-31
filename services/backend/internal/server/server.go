package server

import (
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"chainmark/backend/internal/audit"
	"chainmark/backend/internal/config"
	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/jobs"
)

type Server struct {
	cfg        *config.Config
	pool       *pgxpool.Pool
	dispatcher *jobs.Dispatcher
	router     chi.Router
	rlMu       sync.Mutex
	loginHits  map[string][]time.Time
	// dummyPasswordHash lets failed logins for unknown emails cost the same
	// hashing time as wrong passwords for real accounts. It is computed on the
	// first login rather than at startup, where it slowed every cold start.
	dummyPasswordHash func() string
}

type authCtxKey struct{}

type AuthContext struct {
	UserID          string
	Email           string
	FullName        string
	ActiveOrgID     string
	OrgRole         string
	SessionID       string
	MFAEnabled      bool
	MFAVerified     bool
	ViaAPIKey       bool
	APIKeyID        string
	IsPlatformAdmin bool
}

func New(cfg *config.Config, pool *pgxpool.Pool, dispatcher *jobs.Dispatcher) *Server {
	s := &Server{
		cfg:        cfg,
		pool:       pool,
		dispatcher: dispatcher,
		loginHits:  map[string][]time.Time{},
	}
	s.dummyPasswordHash = sync.OnceValue(func() string {
		hash, _ := crypto.HashPassword("chainmark-timing-equaliser")
		return hash
	})
	s.router = s.buildRouter()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.router.ServeHTTP(w, r)
}

func (s *Server) buildRouter() chi.Router {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			next.ServeHTTP(&onceResponseWriter{ResponseWriter: w}, r)
		})
	})
	r.Use(middleware.Timeout(50 * time.Second))
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
			w.Header().Set("Pragma", "no-cache")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("X-Frame-Options", "DENY")
			w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
			w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
			next.ServeHTTP(w, r)
		})
	})
	// Only explicitly configured origins may make credentialed cross-origin calls.
	// The web app reaches the API same-origin through its /api/v1 rewrite, so preview
	// deployments that need direct access must be listed in ALLOWED_ORIGINS.
	// An empty list would make the CORS middleware allow every origin, so fall
	// back to the app's own URL.
	origins := s.cfg.AllowedOrigins
	if len(origins) == 0 && s.cfg.AppURL != "" {
		origins = []string{s.cfg.AppURL}
	}
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   origins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-CSRF-Token", "Idempotency-Key"},
		AllowCredentials: true,
		MaxAge:           300,
	}))

	r.NotFound(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]any{
			"error": "route not found",
		})
	})

	r.Get("/health", s.handleHealth)

	r.Route("/api/v1", func(r chi.Router) {
		r.Get("/health", s.handleHealth)
		// Public endpoints (no login required)
		r.Post("/auth/register", s.handleRegister)
		r.Post("/auth/login", s.handleLogin)
		r.Post("/auth/logout", s.handleLogout)
		r.Post("/auth/password/forgot", s.handleForgotPassword)
		r.Post("/auth/password/reset", s.handleResetPassword)
		r.Post("/auth/email/verify", s.handleVerifyEmail)
		r.Post("/public/quick-scan", s.handlePublicQuickScan) // Free lead-magnet domain/trust-centre instant check
		r.Get("/public/approvals/{token}", s.handleGetPublicApproval)
		r.Post("/public/approvals/{token}/decide", s.handleDecidePublicApproval)
		r.Get("/public/trust/{slug}", s.handleGetPublicTrustProfile)
		r.Get("/public/invites/{token}", s.handleGetPublicInvite)
		r.Get("/public/session", s.handleGetPublicSession)
		r.Post("/integrations/jira/webhook", s.handleJiraInboundWebhook)
		r.Get("/integrations/{provider}/oauth/callback", s.handleIntegrationOAuthCallback)
		// Scheduled jobs for serverless deployments (Vercel Cron sends GET with a Bearer CRON_SECRET).
		r.Get("/internal/cron/{task}", s.handleInternalCron)
		r.Post("/internal/cron/{task}", s.handleInternalCron)

		// Authenticated endpoints
		r.Group(func(r chi.Router) {
			r.Use(s.requireAuth)

			// Auth, MFA, Multi-org, SSO, API Keys, Invite Links
			r.Get("/auth/session", s.handleGetSession)
			r.Patch("/auth/account", s.handleUpdateAccount)
			r.Get("/auth/available-orgs", s.handleAvailableOrgs)
			r.Post("/auth/switch-org", s.handleSwitchOrg)
			r.Get("/invite-links", s.handleListInviteLinks)
			r.Post("/invite-links", s.handleCreateInviteLink)
			r.Delete("/invite-links/{id}", s.handleRevokeInviteLink)
			r.Post("/invites/{token}/accept", s.handleAcceptInviteLink)
			r.Post("/auth/mfa/totp/setup", s.handleMFASetup)
			r.Post("/auth/mfa/totp/verify", s.handleMFAVerify)
			r.Post("/auth/mfa/challenge", s.handleMFAChallenge)
			r.Post("/auth/email/resend-verification", s.handleResendVerification)
			r.Get("/sso/config", s.handleGetSSOConfig)
			r.Put("/sso/config", s.handleUpsertSSOConfig)
			r.Get("/auth/api-keys", s.handleListAPIKeys)
			r.Post("/auth/api-keys", s.handleCreateAPIKey)
			r.Delete("/auth/api-keys/{id}", s.handleRevokeAPIKey)

			// Orgs, Private Vendors, Network Invites, Connections, Merges, Federation
			r.Get("/org", s.handleGetOrg)
			r.Patch("/org", s.handleUpdateOrg)
			r.Post("/orgs", s.handleCreateOrg)
			r.Get("/org/users", s.handleListOrgUsers)
			r.Post("/org/users/invite", s.handleInviteOrgUser)
			r.Patch("/org/users/{id}/role", s.handleUpdateOrgUserRole)
			r.Get("/notifications", s.notifications)
			r.Post("/notifications", s.notifications)
			r.Get("/directory", s.directory)
			r.Post("/directory/{action}", s.updateDirectory)
			r.Get("/orgs/search", s.handleSearchNetworkOrgs)
			r.Post("/vendors/private", s.handleCreatePrivateVendor)
			r.Post("/vendors/invite", s.handleInviteNetworkVendor)
			r.Get("/connections", s.handleListConnections)
			r.Get("/connections/{id}", s.handleGetConnection)
			r.Patch("/connections/{id}", s.handleUpdateConnection)
			r.Post("/connections/{id}/respond", s.handleRespondConnection)
			r.Post("/connections/{id}/upgrade-to-network", s.handleUpgradePrivateToNetwork)
			r.Get("/merge-requests", s.handleListMergeRequests)
			r.Post("/merge-requests", s.handleCreateMergeRequest)
			r.Post("/merge-requests/{id}/resolve", s.handleResolveMergeRequest)
			r.Get("/federated/overview", s.handleFederatedOverview)
			r.Post("/federated/sub-entities", s.handleAddFederatedSubEntity)
			r.Delete("/federated/sub-entities/{id}", s.handleRemoveFederatedSubEntity)
			r.Post("/federated/communications", s.handleCreateFederatedComm)

			// Framework, Scoping, Products, Answers, Policies, Custom Questions
			r.Get("/framework/active", s.handleGetActiveFramework)
			r.Get("/products", s.handleListProducts)
			r.Post("/products", s.handleCreateProduct)
			r.Get("/assessments/official", s.handleGetOrCreateOfficialAnswerSet)
			r.Put("/assessments/answer-sets/{id}/scoping", s.handleSaveScopingAnswers)
			r.Put("/assessments/answer-sets/{id}/answers", s.handleSaveControlAnswers)
			r.Get("/connections/{id}/compliance", s.handleGetConnectionCompliance)
			r.Get("/policies", s.handleListPolicies)
			r.Post("/policies", s.handleCreatePolicy)
			r.Put("/policies/{id}", s.handleUpdatePolicy)
			r.Get("/custom-questions", s.handleListCustomQuestions)
			r.Post("/custom-questions", s.handleCreateCustomQuestion)
			r.Get("/connections/{id}/custom-answers", s.handleListCustomAnswers)
			r.Put("/connections/{id}/custom-answers", s.handleSaveCustomAnswers)

			// Documents, ClamAV, Trust Centre & AI Engine
			r.Get("/documents", s.handleListDocuments)
			r.Post("/documents/upload", s.handleUploadDocument)
			r.Get("/documents/{id}/download", s.handleDownloadDocument)
			r.Get("/evidence-links", s.handleListEvidenceLinks)
			r.Post("/evidence-links", s.handleCreateEvidenceLink)
			r.Delete("/evidence-links/{id}", s.handleDeleteEvidenceLink)
			r.Post("/vendors/{orgId}/trust-centre/fetch", s.handleFetchTrustCentre)
			r.Get("/vendors/{orgId}/trust-centre", s.handleGetTrustCentre)
			r.Post("/connections/{id}/ai/mapping-runs", s.handleStartAIMapping)
			r.Get("/connections/{id}/ai/mapping-runs/current", s.handleGetLatestAIMapping)
			r.Post("/connections/{id}/ai/summary", s.handleGenerateAISummary)
			r.Post("/connections/{id}/ai/review", s.handleGenerateAIReview)
			r.Get("/connections/{id}/ai/findings", s.handleListAIFindings)
			r.Post("/ai/findings/{findingId}/feedback", s.handleAIFindingFeedback)

			// Action Centre, Reviews, Discussions, Remediations, Risk Register, Boss Approvals
			r.Get("/action-centre", s.handleActionCentre)
			r.Get("/connections/{id}/reviews", s.handleListConnectionReviews)
			r.Post("/connections/{id}/reviews", s.handleCreateConnectionReview)
			r.Delete("/connections/{id}/reviews/latest", s.handleUndoLatestConnectionReview)
			r.Put("/connections/{id}/controls/{controlId}/review", s.handleUpsertControlReview)
			r.Get("/connections/{id}/discussions", s.handleListDiscussions)
			r.Post("/connections/{id}/discussions", s.handlePostDiscussionMessage)
			r.Get("/remediations", s.handleListRemediations)
			r.Post("/remediations", s.handleCreateRemediation)
			r.Patch("/remediations/{id}/status", s.handleUpdateRemediationStatus)
			r.Post("/remediations/{id}/push-jira", s.handlePushRemediationToJira)
			r.Get("/risks", s.handleListRisks)
			r.Post("/risks", s.handleCreateRisk)
			r.Patch("/risks/{id}", s.handleUpdateRisk)
			r.Get("/risks/matrix-config", s.handleGetRiskMatrixConfig)
			r.Put("/risks/matrix-config", s.handleUpdateRiskMatrixConfig)
			r.Post("/connections/{id}/business-approval", s.handleCreateBusinessApproval)
			r.Get("/connections/{id}/business-approvals", s.handleListBusinessApprovals)

			// Supply Chain Graph, Go Outside-In Scanner & Emerging Threats
			r.Get("/own-critical-suppliers", s.handleListOwnCriticalSuppliers)
			r.Post("/own-critical-suppliers", s.handleAddOwnCriticalSupplier)
			r.Delete("/own-critical-suppliers/{id}", s.handleDeleteOwnCriticalSupplier)
			r.Get("/network/graph", s.handleGetNetworkGraph)
			r.Get("/external-monitoring/assets", s.handleListExternalAssets)
			r.Post("/external-monitoring/assets", s.handleAddExternalAsset)
			r.Post("/external-monitoring/assets/{id}/scan-now", s.handleScanExternalAssetNow)
			r.Get("/connections/{id}/external-monitoring/results", s.handleGetConnectionScanResults)
			r.Get("/threats", s.handleListThreats)
			r.Post("/threats", s.handlePublishThreat)
			r.Get("/threats/{id}/metrics", s.handleGetThreatMetrics)
			r.Put("/threats/{id}/respond", s.handleRespondThreat)

			// Communities, Review Sharing, Insights, Reporting, Integrations, Audit Logs
			r.Get("/communities", s.handleListCommunities)
			r.Post("/communities/{id}/join", s.handleJoinCommunity)
			r.Post("/communities/{id}/leave", s.handleLeaveCommunity)
			r.Get("/communities/{id}/posts", s.handleListCommunityPosts)
			r.Post("/communities/{id}/posts", s.handleCreateCommunityPost)
			r.Get("/review-sharing/grants", s.handleListReviewSharingGrants)
			r.Post("/review-sharing/grants", s.handleRequestReviewSharing)
			r.Get("/review-sharing/grants/{id}", s.handleGetSharedReview)
			r.Patch("/review-sharing/grants/{id}", s.handleUpdateReviewSharingGrant)
			r.Post("/insights/query", s.handleInsightsQuery)
			r.Get("/insights/saved-queries", s.handleListSavedQueries)
			r.Post("/insights/saved-queries", s.handleCreateSavedQuery)
			r.Get("/reporting/executive", s.handleExecutiveReporting)
			r.Get("/integrations", s.handleListIntegrations)
			r.Put("/integrations/{provider}", s.handleUpsertIntegration)
			r.Delete("/integrations/{provider}", s.handleDeleteIntegration)
			r.Get("/integrations/{provider}/oauth/start", s.handleIntegrationOAuthStart)
			r.Post("/integrations/slack/test", s.handleTestSlackIntegration)
			r.Post("/integrations/jira/inbound-secret", s.handleRotateJiraInboundSecret)
			r.Get("/webhooks", s.handleListWebhooks)
			r.Post("/webhooks", s.handleCreateWebhook)
			r.Delete("/webhooks/{id}", s.handleDeleteWebhook)
			r.Get("/audit-logs", s.handleListAuditLogs)
			r.Get("/audit-logs/export.csv", s.handleExportAuditLogsCSV)

			// Platform Admin console endpoints
			r.Route("/admin", func(r chi.Router) {
				r.Use(s.requirePlatformAdmin)
				r.Get("/overview", s.handleAdminOverview)
				r.Get("/orgs", s.handleAdminListOrgs)
				r.Patch("/orgs/{id}", s.handleAdminUpdateOrg)
				r.Get("/threats", s.handleAdminListThreats)
				r.Post("/threats", s.handleAdminPublishGlobalThreat)
				r.Delete("/threats/{id}", s.handleAdminDeleteThreat)
				r.Get("/admins", s.handleAdminListAdmins)
				r.Post("/admins", s.handleAdminCreateOrPromoteAdmin)
				r.Delete("/admins/{id}", s.handleAdminRevokeAdmin)
				r.Get("/audit-logs", s.handleAdminAuditLogs)
			})
		})
	})

	return r
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	dbOK := s.pool.Ping(r.Context()) == nil
	writeJSON(w, http.StatusOK, map[string]any{
		"status":  "ok",
		"service": "chainmark-go-api",
		"db_ok":   dbOK,
		"time":    time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		isMutation := r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodPatch || r.Method == http.MethodDelete

		// 1. Check Bearer API key. A key acts with the lower of its own role and its
		//    creator's current role, and stops working once the creator leaves the org.
		authHdr := r.Header.Get("Authorization")
		if strings.HasPrefix(authHdr, "Bearer cm_") {
			rawKey := strings.TrimPrefix(authHdr, "Bearer ")
			hash := crypto.SHA256Hex(rawKey)
			var keyID, orgID, keyName, keyRole, creatorRole string
			err := s.pool.QueryRow(ctx, `
				SELECT k.id, k.org_id, k.name, k.role, COALESCE(m.role, '')
				FROM api_keys k
				LEFT JOIN org_memberships m ON m.org_id = k.org_id AND m.user_id = k.created_by
				WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > NOW())
			`, hash).Scan(&keyID, &orgID, &keyName, &keyRole, &creatorRole)
			if err != nil {
				writeError(w, http.StatusUnauthorized, "invalid or revoked API key")
				return
			}
			if creatorRole == "" {
				writeError(w, http.StatusUnauthorized, "this API key's creator is no longer a member of the organisation; mint a new key")
				return
			}
			_, _ = s.pool.Exec(ctx, `UPDATE api_keys SET last_used_at = NOW() WHERE id = $1`, keyID)
			ac := &AuthContext{
				FullName:    "API Key: " + keyName,
				ActiveOrgID: orgID,
				OrgRole:     minRole(keyRole, creatorRole),
				ViaAPIKey:   true,
				APIKeyID:    keyID,
			}
			// Keys are organisation credentials, not people: they cannot manage
			// sessions, MFA or other keys, and cannot create organisations.
			if (strings.HasPrefix(r.URL.Path, "/api/v1/auth/") && !(r.Method == http.MethodGet && r.URL.Path == "/api/v1/auth/session")) ||
				r.URL.Path == "/api/v1/orgs" {
				writeError(w, http.StatusForbidden, "API keys cannot manage sessions, MFA, API keys or organisations")
				return
			}
			if ac.OrgRole == "viewer" && isMutation && r.URL.Path != "/api/v1/insights/query" {
				writeError(w, http.StatusForbidden, "this API key is read-only")
				return
			}
			if s.connectionAccess(w, r, ac) {
				next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, authCtxKey{}, ac)))
			}
			return
		}

		// 2. Check Session cookie (or Bearer session token fallback)
		var token string
		if c, err := r.Cookie("cm_session"); err == nil && c.Value != "" {
			token = c.Value
		} else if strings.HasPrefix(authHdr, "Bearer ") {
			token = strings.TrimPrefix(authHdr, "Bearer ")
		}
		if token == "" {
			writeError(w, http.StatusUnauthorized, "authentication required")
			return
		}

		tokenHash := crypto.SHA256Hex(token)
		var ac AuthContext
		var dbIsAdmin bool
		err := s.pool.QueryRow(ctx, `
			SELECT s.id, u.id, u.email, u.full_name, u.mfa_enabled, s.mfa_verified,
			       COALESCE(s.active_org_id::text, ''), COALESCE(m.role, 'viewer'), u.is_platform_admin
			FROM sessions s
			JOIN users u ON u.id = s.user_id
			LEFT JOIN org_memberships m ON m.user_id = u.id AND m.org_id = s.active_org_id
			WHERE s.token_hash = $1 AND s.expires_at > NOW() AND (s.active_org_id IS NULL OR m.user_id IS NOT NULL)
		`, tokenHash).Scan(&ac.SessionID, &ac.UserID, &ac.Email, &ac.FullName, &ac.MFAEnabled, &ac.MFAVerified, &ac.ActiveOrgID, &ac.OrgRole, &dbIsAdmin)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "session expired or invalid")
			return
		}
		ac.IsPlatformAdmin = dbIsAdmin || s.cfg.IsPlatformAdmin(ac.Email)

		// A session that has not passed the second factor may only read its own
		// state or complete the MFA challenge.
		if ac.MFAEnabled && !ac.MFAVerified &&
			!(r.Method == http.MethodGet && r.URL.Path == "/api/v1/auth/session") &&
			r.URL.Path != "/api/v1/auth/mfa/challenge" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "multi-factor verification required", "mfa_required": true})
			return
		}

		// Auto-heal session if active_org_id was deleted or empty, by falling back to user's first membership
		if ac.ActiveOrgID == "" {
			var fallbackOrg, fallbackRole string
			if s.pool.QueryRow(ctx, `SELECT org_id::text, role FROM org_memberships WHERE user_id = $1 ORDER BY created_at LIMIT 1`, ac.UserID).Scan(&fallbackOrg, &fallbackRole) == nil && fallbackOrg != "" {
				ac.ActiveOrgID = fallbackOrg
				ac.OrgRole = fallbackRole
				_, _ = s.pool.Exec(ctx, `UPDATE sessions SET active_org_id = $1 WHERE id = $2`, fallbackOrg, ac.SessionID)
			}
		}

		// Allow org-less users to access session/org-bootstrap/invite-accept endpoints (and platform admins to access /admin/*)
		orgBootstrapAllowed := r.URL.Path == "/api/v1/auth/session" ||
			r.URL.Path == "/api/v1/auth/available-orgs" ||
			r.URL.Path == "/api/v1/auth/switch-org" ||
			r.URL.Path == "/api/v1/orgs" ||
			strings.HasPrefix(r.URL.Path, "/api/v1/invites/") ||
			strings.HasPrefix(r.URL.Path, "/api/v1/auth/mfa/") ||
			(ac.IsPlatformAdmin && strings.HasPrefix(r.URL.Path, "/api/v1/admin/"))
		if ac.ActiveOrgID == "" && !orgBootstrapAllowed {
			writeError(w, http.StatusPreconditionRequired, "no active organisation; please create or join an organisation first")
			return
		}

		// Enforce Viewer read-only role across all mutating endpoints (except platform admin routes for platform admins)
		viewerAllowedPost := r.URL.Path == "/api/v1/notifications" || r.URL.Path == "/api/v1/auth/switch-org" ||
			r.URL.Path == "/api/v1/orgs" ||
			r.URL.Path == "/api/v1/insights/query" ||
			r.URL.Path == "/api/v1/auth/email/resend-verification" ||
			r.URL.Path == "/api/v1/auth/account" ||
			strings.HasPrefix(r.URL.Path, "/api/v1/invites/") ||
			strings.HasPrefix(r.URL.Path, "/api/v1/auth/mfa/") ||
			(ac.IsPlatformAdmin && strings.HasPrefix(r.URL.Path, "/api/v1/admin/"))
		if ac.OrgRole == "viewer" && isMutation && !viewerAllowedPost {
			writeError(w, http.StatusForbidden, "viewers have read-only access and cannot modify organisation data")
			return
		}

		if s.connectionAccess(w, r, &ac) {
			next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, authCtxKey{}, &ac)))
		}
	})
}

func getAuth(r *http.Request) *AuthContext {
	v, _ := r.Context().Value(authCtxKey{}).(*AuthContext)
	return v
}

func (s *Server) auditLog(r *http.Request, action, resourceType, resourceID string, after any) {
	ac := getAuth(r)
	var orgID, userID *string
	label := "anonymous"
	if ac != nil {
		if ac.ActiveOrgID != "" {
			o := ac.ActiveOrgID
			orgID = &o
		}
		if ac.UserID != "" {
			u := ac.UserID
			userID = &u
		}
		label = ac.Email
		if label == "" {
			label = ac.FullName
		}
	}
	audit.Record(r.Context(), s.pool, audit.Entry{
		OrgID:        orgID,
		ActorUserID:  userID,
		ActorLabel:   label,
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		After:        after,
		IPAddress:    r.RemoteAddr,
	})
}

type onceResponseWriter struct {
	http.ResponseWriter
	wroteHeader bool
	wroteError  bool
}

func (o *onceResponseWriter) WriteHeader(code int) {
	if o.wroteHeader {
		return
	}
	o.wroteHeader = true
	if code >= 500 {
		o.wroteError = true
	}
	o.ResponseWriter.WriteHeader(code)
}

func (o *onceResponseWriter) Write(b []byte) (int, error) {
	if o.wroteError && !o.wroteHeader {
		return len(b), nil
	}
	if !o.wroteHeader {
		o.wroteHeader = true
	}
	return o.ResponseWriter.Write(b)
}

func (o *onceResponseWriter) Unwrap() http.ResponseWriter {
	return o.ResponseWriter
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	if ow, ok := w.(*onceResponseWriter); ok && ow.wroteHeader {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	msg = strings.TrimSpace(msg)
	if len(msg) > 0 {
		r := []rune(msg)
		if r[0] >= 'a' && r[0] <= 'z' {
			r[0] = r[0] - 'a' + 'A'
		}
		msg = string(r)
		last := msg[len(msg)-1]
		if last != '.' && last != '!' && last != '?' {
			msg += "."
		}
	}
	writeJSON(w, status, map[string]string{"error": msg})
}

var roleRanks = map[string]int{"viewer": 0, "analyst": 1, "admin": 2, "owner": 3}

// roleRank orders membership roles; unknown roles rank below viewer.
func roleRank(role string) int {
	if rank, ok := roleRanks[role]; ok {
		return rank
	}
	return -1
}

func isAdminRole(role string) bool {
	return role == "owner" || role == "admin"
}

// minRole returns the less privileged of two roles. Owner is capped at admin,
// because an API key never holds ownership.
func minRole(a, b string) string {
	if a == "owner" {
		a = "admin"
	}
	if b == "owner" {
		b = "admin"
	}
	if roleRank(a) <= roleRank(b) {
		return a
	}
	return b
}

// requireAdmin writes a 403 and returns false unless the caller is an owner or
// admin of the active organisation.
func requireAdmin(w http.ResponseWriter, ac *AuthContext, action string) bool {
	if ac != nil && isAdminRole(ac.OrgRole) {
		return true
	}
	writeError(w, http.StatusForbidden, "only organisation owners or admins can "+action)
	return false
}

// userIsOrgAdmin reports whether a person (not an API key) is an owner or admin of orgID.
func (s *Server) userIsOrgAdmin(ctx context.Context, userID, orgID string) bool {
	if userID == "" || !isValidUUID(orgID) {
		return false
	}
	var ok bool
	_ = s.pool.QueryRow(ctx, `
		SELECT EXISTS(SELECT 1 FROM org_memberships WHERE user_id = $1 AND org_id = $2 AND role IN ('owner', 'admin'))
	`, userID, orgID).Scan(&ok)
	return ok
}

// supplierAccess reports whether the active organisation may act on supplierOrgID's
// outside-in data: its own org, a private vendor record it owns, or (when
// allowConnected) a supplier it has an active connection with.
func (s *Server) supplierAccess(ctx context.Context, activeOrgID, supplierOrgID string, allowConnected bool) bool {
	if supplierOrgID == activeOrgID {
		return true
	}
	if !isValidUUID(supplierOrgID) {
		return false
	}
	var ok bool
	_ = s.pool.QueryRow(ctx, `
		SELECT EXISTS(SELECT 1 FROM organisations WHERE id = $1 AND is_private_record = TRUE AND private_owner_org_id = $2)
		    OR ($3 AND EXISTS(
		        SELECT 1 FROM connections
		        WHERE client_org_id = $2 AND supplier_org_id = $1
		          AND mode IN ('private_only', 'network_invited', 'network_connected')))
	`, supplierOrgID, activeOrgID, allowConnected).Scan(&ok)
	return ok
}

func writeServerError(w http.ResponseWriter, err error, publicMsg string) {
	if err != nil {
		slog.Error("api error", "public_msg", publicMsg, "err", err)
	}
	if publicMsg == "" {
		publicMsg = "internal server error"
	}
	writeError(w, http.StatusInternalServerError, publicMsg)
}

var emailSafeRe = regexp.MustCompile(`^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$`)

func isValidEmail(raw string) bool {
	s := strings.TrimSpace(raw)
	if s == "" || len(s) > 254 || strings.ContainsAny(s, "<>\"' \t\r\n") {
		return false
	}
	addr, err := mail.ParseAddress(s)
	if err != nil || addr.Address != s {
		return false
	}
	return emailSafeRe.MatchString(s)
}

// clientIP returns the caller's address without its port. RealIP middleware has
// already applied X-Forwarded-For / X-Real-IP, so behind an untrusted proxy this
// value can be spoofed; use it only for coarse abuse limits.
func clientIP(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

func isValidUUID(raw string) bool {
	_, err := uuid.Parse(strings.TrimSpace(raw))
	return err == nil
}

// checkRateLimit allows up to `limit` requests per `window` for a given key.
func (s *Server) checkRateLimit(key string, limit int, window time.Duration) bool {
	s.rlMu.Lock()
	defer s.rlMu.Unlock()
	now := time.Now()
	cutoff := now.Add(-window)
	hits := s.loginHits[key]
	kept := hits[:0]
	for _, t := range hits {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= limit {
		s.loginHits[key] = kept
		return false
	}
	s.loginHits[key] = append(kept, now)
	return true
}

// checkLoginRateLimit allows up to 10 attempts per 15-minute window per key.
func (s *Server) checkLoginRateLimit(key string) bool {
	return s.checkRateLimit(key, 10, 15*time.Minute)
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	return json.NewDecoder(r.Body).Decode(dst)
}

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string, expires time.Time) {
	secure := r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
	http.SetCookie(w, &http.Cookie{
		Name:     "cm_session",
		Value:    token,
		Path:     "/",
		Expires:  expires,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
}

func normalizeOrgName(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	for _, suffix := range []string{" ltd", " limited", " inc", " inc.", " llc", " corp", " corporation", " plc", " uk", " payments", " services", " group"} {
		s = strings.TrimSuffix(s, suffix)
	}
	var out strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			out.WriteRune(r)
		}
	}
	return out.String()
}

// Only the buyer may read private assessments. A connected supplier participates in discussions.
func (s *Server) connectionAccess(w http.ResponseWriter, r *http.Request, ac *AuthContext) bool {
	path, ok := strings.CutPrefix(r.URL.Path, "/api/v1/connections/")
	if !ok {
		return true
	}
	id, action, _ := strings.Cut(path, "/")
	var buyer, supplier, mode string
	if s.pool.QueryRow(r.Context(), `SELECT client_org_id,supplier_org_id,mode FROM connections WHERE id=$1`, id).Scan(&buyer, &supplier, &mode) == nil {
		if ac.ActiveOrgID == buyer || (ac.ActiveOrgID == supplier && (action == "respond" || mode == "network_connected" && (action == "" || action == "discussions" || action == "custom-answers"))) {
			return true
		}
	}
	writeError(w, http.StatusForbidden, "connection access denied")
	return false
}
