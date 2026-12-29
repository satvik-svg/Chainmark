package handler

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"sync"

	"chainmark/backend/internal/config"
	"chainmark/backend/internal/db"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/server"
)

var (
	initOnce sync.Once
	srv      http.Handler
	initErr  error
)

func Handler(w http.ResponseWriter, r *http.Request) {
	initOnce.Do(func() {
		cfg := config.Load()
		pool, err := db.NewPool(context.Background(), cfg.DatabaseURL)
		if err != nil {
			initErr = err
			return
		}
		dispatcher := jobs.NewDispatcher(cfg, pool)
		srv = server.New(cfg, pool, dispatcher)
	})
	if initErr != nil {
		// Log the detail; never echo driver errors (hosts, users) to callers.
		slog.Error("api initialisation failed", "err", initErr)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"error":"service temporarily unavailable"}`))
		return
	}

	// Restore clean path when rewritten by Vercel
	if orig := r.URL.Query().Get("__rlpath"); orig != "" {
		for strings.HasPrefix(orig, "//") {
			orig = orig[1:]
		}
		if !strings.HasPrefix(orig, "/") {
			orig = "/" + orig
		}
		r.URL.Path = orig
		r.URL.RawPath = ""
		q := r.URL.Query()
		q.Del("__rlpath")
		r.URL.RawQuery = q.Encode()
		r.RequestURI = r.URL.RequestURI()
	}

	srv.ServeHTTP(w, r)
}
