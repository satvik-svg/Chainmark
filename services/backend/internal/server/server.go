package server

import (
	"context"
	"encoding/json"
	"log/slog"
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
}

type authCtxKey struct{}

type AuthContext struct {
	UserID      string
	Email       string
	FullName    string
	ActiveOrgID string
	OrgRole     string
	SessionID   string
	MFAEnabled  bool
	MFAVerified bool
	ViaAPIKey   bool
}

func New(cfg *config.Config, pool *pgxpool.Pool, dispatcher *jobs.Dispatcher) *Server {
	s := &Server{
		cfg:        cfg,
		pool:       pool,
		dispatcher: dispatcher,
		loginHits:  map[string][]time.Time{},
	}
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
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   append(s.cfg.AllowedOrigins, "https://*.vercel.app"),
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-CSRF-Token"},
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
		r.Post("/public/quick-scan", s.handlePublicQuickScan) // Free lead-magnet domain/trust-centre instant check
		r.Get("/public/approvals/{token}", s.handleGetPublicApproval)
		r.Post("/public/approvals/{token}/decide", s.handleDecidePublicApproval)
		r.Post("/integrations/jira/webhook", s.handleJiraInboundWebhook)

		// Authenticated endpoints
		r.Group(func(r chi.Router) {
			r.Use(s.requireAuth)

			// Auth, MFA, Multi-org, SSO, API Keys
			r.Get("/auth/session", s.handleGetSession)
			r.Get("/auth/available-orgs", s.handleAvailableOrgs)
			r.Post("/auth/switch-org", s.handleSwitchOrg)
			r.Post("/auth/mfa/totp/setup", s.handleMFASetup)
			r.Post("/auth/mfa/totp/verify", s.handleMFAVerify)
			r.Post("/auth/mfa/challenge", s.handleMFAChallenge)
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
			r.Post("/connections/{id}/reviews", s.handleCreateConnectionReview)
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
			r.Get("/communities/{id}/posts", s.handleListCommunityPosts)
			r.Post("/communities/{id}/posts", s.handleCreateCommunityPost)
			r.Get("/review-sharing/grants", s.handleListReviewSharingGrants)
			r.Post("/review-sharing/grants", s.handleRequestReviewSharing)
			r.Patch("/review-sharing/grants/{id}", s.handleUpdateReviewSharingGrant)
			r.Post("/insights/query", s.handleInsightsQuery)
			r.Get("/insights/saved-queries", s.handleListSavedQueries)
			r.Post("/insights/saved-queries", s.handleCreateSavedQuery)
			r.Get("/reporting/executive", s.handleExecutiveReporting)
			r.Get("/integrations", s.handleListIntegrations)
			r.Put("/integrations/{provider}", s.handleUpsertIntegration)
			r.Get("/webhooks", s.handleListWebhooks)
			r.Post("/webhooks", s.handleCreateWebhook)
			r.Delete("/webhooks/{id}", s.handleDeleteWebhook)
			r.Get("/audit-logs", s.handleListAuditLogs)
			r.Get("/audit-logs/export.csv", s.handleExportAuditLogsCSV)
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

		// 1. Check Bearer API key
		authHdr := r.Header.Get("Authorization")
		if strings.HasPrefix(authHdr, "Bearer cm_") {
			rawKey := strings.TrimPrefix(authHdr, "Bearer ")
			hash := crypto.SHA256Hex(rawKey)
			var orgID, keyName string
			err := s.pool.QueryRow(ctx, `
				SELECT org_id, name FROM api_keys
				WHERE key_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())
			`, hash).Scan(&orgID, &keyName)
			if err != nil {
				writeError(w, http.StatusUnauthorized, "invalid or revoked API key")
				return
			}
			_, _ = s.pool.Exec(ctx, `UPDATE api_keys SET last_used_at = NOW() WHERE key_hash = $1`, hash)
			ac := &AuthContext{
				FullName:    "API Key: " + keyName,
				ActiveOrgID: orgID,
				OrgRole:     "admin",
				ViaAPIKey:   true,
			}
			next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, authCtxKey{}, ac)))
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
		err := s.pool.QueryRow(ctx, `
			SELECT s.id, u.id, u.email, u.full_name, u.mfa_enabled, s.mfa_verified,
			       COALESCE(s.active_org_id::text, ''), COALESCE(m.role, 'analyst')
			FROM sessions s
			JOIN users u ON u.id = s.user_id
			LEFT JOIN org_memberships m ON m.user_id = u.id AND m.org_id = s.active_org_id
			WHERE s.token_hash = $1 AND s.expires_at > NOW()
		`, tokenHash).Scan(&ac.SessionID, &ac.UserID, &ac.Email, &ac.FullName, &ac.MFAEnabled, &ac.MFAVerified, &ac.ActiveOrgID, &ac.OrgRole)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "session expired or invalid")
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

		// Allow org-less users to access session/org-bootstrap endpoints cleanly without 500 UUID errors
		orgBootstrapAllowed := r.URL.Path == "/api/v1/auth/session" ||
