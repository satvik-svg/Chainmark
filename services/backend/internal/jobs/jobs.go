package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"log/slog"
	"sync"
	"time"

	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"chainmark/backend/internal/ai"
	"chainmark/backend/internal/config"
	"chainmark/backend/internal/integrations"
	"chainmark/backend/internal/scanner"
)

const (
	TaskScanAsset      = "scanner:run_asset"
	TaskAIMapping      = "ai:mapping_run"
	TaskTrustCentre    = "trust_centre:fetch"
	TaskSendEmail      = "email:send"
	TaskDispatchEvent  = "webhook:deliver"
	TaskDailyReminders = "cron:daily_reminders"
	TaskStuckWatchdog  = "cron:stuck_ai_watchdog"
)

type Dispatcher struct {
	cfg       *config.Config
	pool      *pgxpool.Pool
	asynqCli  *asynq.Client
	redisCli  *redis.Client
	memMu     sync.Mutex
	memLimits map[string]time.Time
}

func NewDispatcher(cfg *config.Config, pool *pgxpool.Pool) *Dispatcher {
	d := &Dispatcher{
		cfg:       cfg,
		pool:      pool,
		memLimits: map[string]time.Time{},
	}
	if cfg.RedisURL != "" {
		if opt, err := asynq.ParseRedisURI(cfg.RedisURL); err == nil {
			d.asynqCli = asynq.NewClient(opt)
		}
		if ropt, err := redis.ParseURL(cfg.RedisURL); err == nil {
			d.redisCli = redis.NewClient(ropt)
		}
	}
	return d
}

func (d *Dispatcher) Close() {
	if d.asynqCli != nil {
		_ = d.asynqCli.Close()
	}
	if d.redisCli != nil {
		_ = d.redisCli.Close()
	}
}

// CheckInviteCooldown prevents DDoS/email spamming of vendors (Redis-backed when configured, memory fallback).
func (d *Dispatcher) CheckInviteCooldown(ctx context.Context, clientOrgID, email string) bool {
	key := fmt.Sprintf("invite_cd:%s:%s", clientOrgID, email)
	if d.redisCli != nil {
		ok, err := d.redisCli.SetNX(ctx, key, "1", 72*time.Hour).Result()
		if err == nil {
			return ok
		}
	}
	d.memMu.Lock()
	defer d.memMu.Unlock()
	if exp, exists := d.memLimits[key]; exists && time.Now().Before(exp) {
		return false
	}
	d.memLimits[key] = time.Now().Add(72 * time.Hour)
	return true
}

func (d *Dispatcher) EnqueueOrRun(ctx context.Context, taskType string, queue string, payload any) error {
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if d.asynqCli != nil {
		task := asynq.NewTask(taskType, b)
		if _, err := d.asynqCli.EnqueueContext(ctx, task, asynq.Queue(queue), asynq.MaxRetry(3)); err == nil {
			return nil
		}
	}
	// Seamless inline execution when running serverless (e.g., Vercel) without a separate Redis worker
	return ExecuteTask(ctx, d.cfg, d.pool, taskType, b)
}

func ExecuteTask(ctx context.Context, cfg *config.Config, pool *pgxpool.Pool, taskType string, payload []byte) error {
	switch taskType {
	case TaskScanAsset:
		var p struct {
			AssetID string `json:"asset_id"`
			Domain  string `json:"domain"`
		}
		if err := json.Unmarshal(payload, &p); err != nil {
			return err
		}
		summary, err := scanner.ScanDomain(ctx, p.Domain)
		if err != nil {
			return err
		}
		summary.AssetID = p.AssetID
		return scanner.PersistScanSummary(ctx, pool, p.AssetID, summary)

	case TaskAIMapping:
		var p struct {
			RunID         string `json:"run_id"`
			ConnectionID  string `json:"connection_id"`
			AnswerSetID   string `json:"answer_set_id"`
			SupplierOrgID string `json:"supplier_org_id"`
			SupplierName  string `json:"supplier_name"`
		}
		if err := json.Unmarshal(payload, &p); err != nil {
			return err
		}
		_, err := ai.RunAIMapping(ctx, cfg, pool, p.RunID, p.ConnectionID, p.AnswerSetID, p.SupplierOrgID, p.SupplierName)
		return err

	case TaskTrustCentre:
		var p struct {
			SupplierOrgID string `json:"supplier_org_id"`
			URL           string `json:"url"`
		}
		if err := json.Unmarshal(payload, &p); err != nil {
			return err
		}
		_, err := ai.FetchTrustCentre(ctx, pool, p.SupplierOrgID, p.URL)
		return err

	case TaskSendEmail:
		var p integrations.EmailPayload
		if err := json.Unmarshal(payload, &p); err != nil {
			return err
		}
		return integrations.SendEmail(ctx, cfg, p)

	case TaskDispatchEvent:
		var p struct {
			OrgID     string         `json:"org_id"`
			EventType string         `json:"event_type"`
			Data      map[string]any `json:"data"`
		}
		if err := json.Unmarshal(payload, &p); err != nil {
			return err
		}
		integrations.DispatchOrgEvent(ctx, cfg, pool, p.OrgID, p.EventType, p.Data)
		return nil

	case TaskDailyReminders:
		return RunDailyReminders(ctx, cfg, pool)

	case TaskStuckWatchdog:
		_, err := pool.Exec(ctx, `
			UPDATE ai_mapping_runs
			SET status = 'stuck', error_message = 'Timed out after 20 minutes'
			WHERE status IN ('queued', 'sources_indexing', 'run_in_progress')
			  AND started_at < NOW() - INTERVAL '20 minutes'
		`)
		return err
	}
	return nil
}

func RunDailyReminders(ctx context.Context, cfg *config.Config, pool *pgxpool.Pool) error {
	// 30-day document expiry reminders
	rows, err := pool.Query(ctx, `
		SELECT d.id, d.file_name, d.expires_at, u.email, d.owner_org_id
		FROM documents d
		JOIN users u ON u.id = d.uploaded_by
		WHERE d.expires_at IS NOT NULL
		  AND d.expires_at <= CURRENT_DATE + INTERVAL '30 days'
		  AND d.expiry_reminder_sent_at IS NULL
		LIMIT 100
	`)
	if err != nil {
		return err
	}
	defer rows.Close()

	for rows.Next() {
		var docID, fileName, email, orgID string
		var exp time.Time
		if rows.Scan(&docID, &fileName, &exp, &email, &orgID) != nil {
			continue
		}
		_ = integrations.SendEmail(ctx, cfg, integrations.EmailPayload{
			To:      email,
			Subject: fmt.Sprintf("[Chainmark] Document expiring soon: %s", fileName),
			HTML:    fmt.Sprintf("<p>Your uploaded evidence <strong>%s</strong> expires on <strong>%s</strong>. Please upload a renewed document.</p>", html.EscapeString(fileName), exp.Format("2006-01-02")),
		})
		integrations.DispatchOrgEvent(ctx, cfg, pool, orgID, "cert.expired", map[string]any{
			"document_id": docID,
			"file_name":   fileName,
			"expires_at":  exp.Format("2006-01-02"),
			"summary":     fmt.Sprintf("Certificate %s expires on %s", fileName, exp.Format("2006-01-02")),
		})
		_, _ = pool.Exec(ctx, `UPDATE documents SET expiry_reminder_sent_at = NOW() WHERE id = $1`, docID)
	}
	slog.Info("completed daily reminders sweep")
	return nil
}

// NewAsynqMux builds the Asynq ServeMux for services/backend/cmd/worker.
func NewAsynqMux(cfg *config.Config, pool *pgxpool.Pool) *asynq.ServeMux {
	mux := asynq.NewServeMux()
	for _, tt := range []string{
		TaskScanAsset,
		TaskAIMapping,
		TaskTrustCentre,
		TaskSendEmail,
		TaskDispatchEvent,
		TaskDailyReminders,
		TaskStuckWatchdog,
	} {
		taskType := tt
		mux.HandleFunc(taskType, func(ctx context.Context, t *asynq.Task) error {
			return ExecuteTask(ctx, cfg, pool, taskType, t.Payload())
		})
	}
	return mux
}
