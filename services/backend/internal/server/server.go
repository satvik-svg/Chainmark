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
