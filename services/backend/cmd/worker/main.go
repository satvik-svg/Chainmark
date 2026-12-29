package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/hibiken/asynq"

	"chainmark/backend/internal/config"
	"chainmark/backend/internal/db"
	"chainmark/backend/internal/jobs"
)

func main() {
	cfg := config.Load()
	if cfg.RedisURL == "" {
		cfg.RedisURL = "redis://127.0.0.1:6379/0"
	}

	ctx := context.Background()
	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		slog.Error("worker failed to connect to NeonDB", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	redisOpt, err := asynq.ParseRedisURI(cfg.RedisURL)
	if err != nil {
		slog.Error("invalid REDIS_URL", "error", err)
		os.Exit(1)
	}

	srv := asynq.NewServer(redisOpt, asynq.Config{
		Concurrency: 10,
		Queues: map[string]int{
			"critical": 6,
			"default":  3,
			"low":      1,
		},
	})

	scheduler := asynq.NewScheduler(redisOpt, nil)
	_, _ = scheduler.Register("0 8 * * *", asynq.NewTask(jobs.TaskDailyReminders, nil), asynq.Queue("default"))
	_, _ = scheduler.Register("*/15 * * * *", asynq.NewTask(jobs.TaskStuckWatchdog, nil), asynq.Queue("low"))
	// Rescan stale outside-in assets every hour, in bounded batches.
	_, _ = scheduler.Register("17 * * * *", asynq.NewTask(jobs.TaskScanAllAssets, []byte(`{"limit":100}`)), asynq.Queue("low"), asynq.Timeout(50*time.Minute))

	mux := jobs.NewAsynqMux(cfg, pool)

	go func() {
		if err := scheduler.Run(); err != nil {
			slog.Error("asynq scheduler failed", "error", err)
		}
	}()

	go func() {
		slog.Info("Chainmark Go Asynq Worker running", "redis", cfg.RedisURL)
		if err := srv.Run(mux); err != nil {
			slog.Error("asynq worker failed", "error", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	scheduler.Shutdown()
	srv.Shutdown()
	slog.Info("Chainmark Go Asynq Worker stopped cleanly")
}
