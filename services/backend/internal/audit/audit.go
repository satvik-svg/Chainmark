package audit

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Entry struct {
	OrgID        *string
	ActorUserID  *string
	ActorLabel   string
	Action       string
	ResourceType string
	ResourceID   string
	Before       any
	After        any
	IPAddress    string
}

func Record(ctx context.Context, pool *pgxpool.Pool, e Entry) {
	if pool == nil {
		return
	}
	var beforeJSON, afterJSON *string
	if e.Before != nil {
		if b, err := json.Marshal(e.Before); err == nil {
			s := string(b)
			beforeJSON = &s
		}
	}
	if e.After != nil {
		if b, err := json.Marshal(e.After); err == nil {
			s := string(b)
			afterJSON = &s
		}
	}
	label := e.ActorLabel
	if label == "" {
		label = "system"
	}
	_, _ = pool.Exec(ctx, `
		INSERT INTO audit_logs (org_id, actor_user_id, actor_label, action, resource_type, resource_id, before_json, after_json, ip_address)
		VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
	`, e.OrgID, e.ActorUserID, label, e.Action, e.ResourceType, e.ResourceID, beforeJSON, afterJSON, e.IPAddress)
}
