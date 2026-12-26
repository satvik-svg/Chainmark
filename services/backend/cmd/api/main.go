package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"chainmark/backend/internal/config"
	"chainmark/backend/internal/db"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/server"
)

func main() {
	cfg := config.Load()
	ctx := context.Background()

	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		slog.Error("failed to connect to NeonDB", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	dispatcher := jobs.NewDispatcher(cfg, pool)
	defer dispatcher.Close()

	srv := server.New(cfg, pool, dispatcher)
	httpSrv := &http.Server{
		Addr:         ":" + cfg.Port,
		Handler:      srv,
		ReadTimeout:  20 * time.Second,
		WriteTimeout: 60 * time.Second,
		IdleTimeout:  90 * time.Second,
	}

	go func() {
		slog.Info("Chainmark Go API listening", "port", cfg.Port, "redis_enabled", cfg.RedisURL != "")
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("server failed", "error", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutdownCtx)
	slog.Info("Chainmark Go API stopped cleanly")
}
