package server

import (
	"encoding/json"
	"net/http"
)

func (s *Server) notifications(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var member string
	var digest bool
	if err := s.pool.QueryRow(r.Context(), `SELECT id,notification_digest FROM org_memberships WHERE org_id=$1 AND user_id=$2`, ac.ActiveOrgID, ac.UserID).Scan(&member, &digest); err != nil {
		writeError(w, 403, "Select an organisation first")
		return
	}
	if r.Method == "POST" {
		var req struct {
			ID      int64 `json:"id"`
			Through int64 `json:"through"`
			Digest  *bool `json:"digest"`
		}
		if decodeJSON(r, &req) != nil {
			writeError(w, 400, "Invalid notification update")
			return
		}
		var err error
		switch {
		case req.Digest != nil:
			_, err = s.pool.Exec(r.Context(), `UPDATE org_memberships SET notification_digest=$2 WHERE id=$1`, member, *req.Digest)
		case req.ID > 0 || req.Through > 0:
			_, err = s.pool.Exec(r.Context(), `UPDATE notifications SET read_at=now() WHERE membership_id=$1 AND read_at IS NULL AND (id=$2 OR id<=$3)`, member, req.ID, req.Through)
		default:
			writeError(w, 400, "Choose a notification")
			return
		}
		if err != nil {
			writeServerError(w, err, "Could not update notifications")
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	var items json.RawMessage
	var unread int
	err := s.pool.QueryRow(r.Context(), `SELECT COALESCE(json_agg(n ORDER BY id DESC),'[]'),coalesce(max(total),0) FROM (
 SELECT id,title,supplier,destination,connection_id,task_id,created_at,read_at,
 count(*) FILTER (WHERE read_at IS NULL) OVER () total FROM notifications
 WHERE membership_id=$1 ORDER BY id DESC LIMIT 50) n`, member).Scan(&items, &unread)
	if err != nil {
		writeServerError(w, err, "Could not load notifications")
		return
	}
	writeJSON(w, 200, map[string]any{"items": items, "unread": unread, "digest": digest, "org": ac.ActiveOrgID})
}
