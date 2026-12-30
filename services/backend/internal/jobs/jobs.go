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
	TaskScanAllAssets  = "cron:scan_stale_assets"
)

// Scheduled scan defaults: assets not scanned for StaleScanAge are rescanned,
// at most DefaultScanBatch per run, ScanConcurrency at a time.
const (
	StaleScanAge     = 7 * 24 * time.Hour
	DefaultScanBatch = 50
	ScanConcurrency  = 5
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

	case TaskScanAllAssets:
		var p struct {
			Limit int `json:"limit"`
		}
		_ = json.Unmarshal(payload, &p)
		_, err := RunScheduledScans(ctx, pool, p.Limit)
		return err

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

// ScheduledScanResult summarises one scheduled scan sweep.
type ScheduledScanResult struct {
	Candidates int `json:"candidates"`
	Scanned    int `json:"scanned"`
	Failed     int `json:"failed"`
}

// RunScheduledScans rescans active assets whose newest result is older than
// StaleScanAge (or that were never scanned), oldest first, with bounded
// concurrency. limit <= 0 means DefaultScanBatch; it is capped at 500.
func RunScheduledScans(ctx context.Context, pool *pgxpool.Pool, limit int) (ScheduledScanResult, error) {
	if limit <= 0 {
		limit = DefaultScanBatch
	}
	if limit > 500 {
		limit = 500
	}
	rows, err := pool.Query(ctx, `
		SELECT a.id, a.value
		FROM external_assets a
		LEFT JOIN LATERAL (
			SELECT max(r.scanned_at) AS last_scanned FROM external_scan_results r WHERE r.asset_id = a.id
		) ls ON TRUE
		WHERE a.status = 'active' AND a.discovery_status = 'verified'
		  AND (ls.last_scanned IS NULL OR ls.last_scanned < NOW() - make_interval(secs => $1))
		ORDER BY ls.last_scanned NULLS FIRST
		LIMIT $2
	`, StaleScanAge.Seconds(), limit)
	if err != nil {
		return ScheduledScanResult{}, err
	}
	type asset struct{ id, domain string }
	var assets []asset
	for rows.Next() {
		var a asset
		if rows.Scan(&a.id, &a.domain) == nil {
			assets = append(assets, a)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return ScheduledScanResult{}, err
	}

	res := ScheduledScanResult{Candidates: len(assets)}
	var mu sync.Mutex
	sem := make(chan struct{}, ScanConcurrency)
	var wg sync.WaitGroup
	for _, a := range assets {
		if ctx.Err() != nil {
			break
		}
		wg.Add(1)
		sem <- struct{}{}
		go func(a asset) {
			defer wg.Done()
			defer func() { <-sem }()
			summary, err := scanner.ScanDomain(ctx, a.domain)
			if err == nil {
				summary.AssetID = a.id
				err = scanner.PersistScanSummary(ctx, pool, a.id, summary)
			}
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				res.Failed++
				slog.Warn("scheduled scan failed", "asset_id", a.id, "err", err)
				return
			}
			res.Scanned++
		}(a)
	}
	wg.Wait()
	slog.Info("scheduled asset scan sweep finished", "candidates", res.Candidates, "scanned", res.Scanned, "failed", res.Failed)
	return res, nil
}

func RunDailyReminders(ctx context.Context, cfg *config.Config, pool *pgxpool.Pool) error {
	// Each deadline stage is recorded once, including when a cron run is retried.
	if _, err := pool.Exec(ctx, `INSERT INTO notifications(membership_id,supplier,destination,title,connection_id,task_id)
 SELECT m.id,m.org_id=c.supplier_org_id,CASE WHEN rr.due_date<current_date THEN 'overdue' ELSE 'due' END,
 CASE WHEN rr.due_date<current_date THEN 'Overdue · ' ELSE 'Due soon · ' END||rr.title,c.id,rr.id
 FROM remediation_requests rr JOIN connections c ON c.id=rr.connection_id
 JOIN org_memberships m ON m.org_id IN (c.client_org_id,c.supplier_org_id)
 WHERE c.mode='network_connected' AND rr.status IN ('open','rejected','in_progress') AND rr.due_date<=current_date+3
 ON CONFLICT DO NOTHING`); err != nil {
		return err
	}
	if cfg.ResendAPIKey != "" {
		if err := sendNotificationDigests(ctx, cfg, pool); err != nil {
			return err
		}
	}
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
		TaskScanAllAssets,
	} {
		taskType := tt
		mux.HandleFunc(taskType, func(ctx context.Context, t *asynq.Task) error {
			return ExecuteTask(ctx, cfg, pool, taskType, t.Payload())
		})
	}
	return mux
}

func sendNotificationDigests(ctx context.Context, cfg *config.Config, pool *pgxpool.Pool) error {
	rows, err := pool.Query(ctx, `SELECT m.id,u.email,max(n.id),count(*) FROM notifications n
 JOIN org_memberships m ON m.id=n.membership_id JOIN users u ON u.id=m.user_id
 WHERE m.notification_digest AND u.email_verified_at IS NOT NULL AND n.read_at IS NULL AND n.emailed_at IS NULL
 GROUP BY m.id,u.email ORDER BY min(n.id) LIMIT 100`)
	if err != nil {
		return err
	}
	type digest struct {
		member, email string
		maxID, count  int64
	}
	var pending []digest
	defer rows.Close()
	for rows.Next() {
		var d digest
		if err := rows.Scan(&d.member, &d.email, &d.maxID, &d.count); err != nil {
			return err
		}
		pending = append(pending, d)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, d := range pending {
		if err := integrations.SendEmail(ctx, cfg, integrations.EmailPayload{To: d.email, Subject: "Chainmark · Workspace activity", HTML: fmt.Sprintf("<p>You have %d new unread updates. Sign in to Chainmark to review them.</p>", d.count)}); err != nil {
			slog.Warn("notification digest delivery failed")
			continue
		}
		if _, err := pool.Exec(ctx, `UPDATE notifications SET emailed_at=now() WHERE membership_id=$1 AND id<=$2 AND emailed_at IS NULL`, d.member, d.maxID); err != nil {
			return err
		}
	}
	return nil
}
