package server

import (
	"context"
	"crypto/subtle"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/jobs"
)

// handleInternalCron runs a scheduled job on demand for deployments without the
// Redis worker (for example Vercel Cron). It requires
// "Authorization: Bearer <CRON_SECRET>" and is disabled when CRON_SECRET is unset.
//
//	/api/v1/internal/cron/scan-assets?limit=25   rescan stale outside-in assets
//	/api/v1/internal/cron/daily-reminders        document-expiry reminders
//	/api/v1/internal/cron/stuck-watchdog         mark stuck AI mapping runs
func (s *Server) handleInternalCron(w http.ResponseWriter, r *http.Request) {
	if s.cfg.CronSecret == "" {
		writeError(w, http.StatusNotFound, "route not found")
		return
	}
	provided, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || subtle.ConstantTimeCompare([]byte(strings.TrimSpace(provided)), []byte(s.cfg.CronSecret)) != 1 {
		writeError(w, http.StatusUnauthorized, "invalid cron credentials")
		return
	}

	// Leave headroom under the 50s request timeout for serverless platforms.
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()

	switch chi.URLParam(r, "task") {
	case "scan-assets":
		limit := 20
		if v, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && v > 0 {
			limit = min(v, 100)
		}
		res, err := jobs.RunScheduledScans(ctx, s.pool, limit)
		if err != nil {
			writeServerError(w, err, "scheduled scan failed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"task": "scan-assets", "result": res})
	case "daily-reminders":
		if err := jobs.ExecuteTask(ctx, s.cfg, s.pool, jobs.TaskDailyReminders, nil); err != nil {
			writeServerError(w, err, "daily reminders failed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"task": "daily-reminders", "ok": true})
	case "stuck-watchdog":
		if err := jobs.ExecuteTask(ctx, s.cfg, s.pool, jobs.TaskStuckWatchdog, nil); err != nil {
			writeServerError(w, err, "watchdog failed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"task": "stuck-watchdog", "ok": true})
	default:
		writeError(w, http.StatusNotFound, "unknown cron task")
	}
}
