package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

func TestFixNotifications(t *testing.T) {
	e := setupTestEnv(t)
	var conn, id string
	if err := e.pool.QueryRow(e.ctx, `INSERT INTO connections(client_org_id,supplier_org_id,mode) VALUES($1,$2,'network_connected') RETURNING id`, e.buyerOrg, e.supOrg).Scan(&conn); err != nil {
		t.Fatal(err)
	}
	if err := e.pool.QueryRow(e.ctx, `INSERT INTO remediation_requests(connection_id,title,description,created_by) VALUES($1,'Test fix','Example',$2) RETURNING id`, conn, e.buyerUser).Scan(&id); err != nil {
		t.Fatal(err)
	}
	const inbox = "/api/v1/notifications"
	check := func(token string, n float64) any {
		t.Helper()
		code, res := e.doJSON("GET", inbox, token, nil)
		if code != 200 || res["unread"] != n {
			t.Fatalf("inbox %d %v", code, res)
		}
		if n == 0 {
			return nil
		}
		item := res["items"].([]any)[0].(map[string]any)
		if item["task_id"] != id {
			t.Fatal(item)
		}
		return item["id"]
	}
	check(e.supTok, 1)
	if code, res := e.doJSON("PATCH", "/api/v1/remediations/"+id+"/status", e.supTok, map[string]any{"status": "in_progress"}); code != 200 {
		t.Fatal(code, res)
	}
	event := check(e.buyerTok, 2)
	e.doJSON("POST", inbox, e.supTok, map[string]any{"id": event})
	check(e.buyerTok, 2)
	e.doJSON("POST", inbox, e.buyerTok, map[string]any{"through": event})
	check(e.buyerTok, 0)
	check(e.supTok, 1)
	if code, _ := e.doJSON("POST", "/api/v1/own-critical-suppliers", e.buyerTok, map[string]any{"org_id": e.supOrg, "supplier_name": "Demo"}); code != 403 {
		t.Fatal(code)
	}

	// Supplier declares its own dependency; connected buyer can list it read-only.
	if code, res := e.doJSON("POST", "/api/v1/own-critical-suppliers", e.supTok, map[string]any{"supplier_name": "Cloudflare", "supplier_domain": "cloudflare.com"}); code != 201 {
		t.Fatalf("supplier own dependency failed: %d %v", code, res)
	}
	if code, res := e.doJSON("GET", "/api/v1/own-critical-suppliers?org_id="+e.supOrg, e.buyerTok, nil); code != 200 {
		t.Fatalf("buyer list connected vendor deps failed: %d %v", code, res)
	} else if list, _ := res["critical_suppliers"].([]any); len(list) != 1 {
		t.Fatalf("expected 1 supplier dependency, got %v", res)
	}

	// Idempotent risk submission prevents double-click duplicates.
	subKey := uuid.NewString()
	postRisk := func() (int, map[string]any) {
		raw, _ := json.Marshal(map[string]any{"name": "Duplicate check risk", "likelihood": 4, "impact": 5})
		req := httptest.NewRequest("POST", "/api/v1/risks", bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", subKey)
		req.AddCookie(&http.Cookie{Name: "cm_session", Value: e.buyerTok})
		rr := httptest.NewRecorder()
		e.srv.ServeHTTP(rr, req)
		var out map[string]any
		_ = json.Unmarshal(rr.Body.Bytes(), &out)
		return rr.Code, out
	}
	c1, r1 := postRisk()
	c2, r2 := postRisk()
	if c1 != 201 || c2 != 200 || r1["id"] == "" || r1["id"] != r2["id"] {
		t.Fatalf("idempotent risk failed: (%d %v) vs (%d %v)", c1, r1, c2, r2)
	}
}
