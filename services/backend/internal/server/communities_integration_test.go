package server

import (
	"net/http"
	"testing"
)

func TestLinkingASubsidiaryKeepsTheVendorWorkspace(t *testing.T) {
	env := setupTestEnv(t)
	bothOrg, _, bothTok := env.newOrg("Buys And Sells", "both")
	for _, c := range []struct{ org, token, want string }{
		{env.supOrg, env.supTok, "supplier"},
		{bothOrg, bothTok, "both"},
		{env.buyerOrg, env.buyerTok, "federated_parent"},
	} {
		code, res := env.doJSON(http.MethodPost, "/api/v1/federated/sub-entities", c.token, map[string]any{"name": "Branch " + c.org[:8]})
		if code != http.StatusCreated {
			t.Fatalf("link subsidiary: %d %v", code, res)
		}
		t.Cleanup(func() { _, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE id = $1`, res["child_org_id"]) })
		var got string
		if err := env.pool.QueryRow(env.ctx, `SELECT org_type FROM organisations WHERE id = $1`, c.org).Scan(&got); err != nil || got != c.want {
			t.Errorf("org_type after linking = %q (%v), want %q", got, err, c.want)
		}
	}
}

func TestNoticesReachSubsidiariesOnly(t *testing.T) {
	env := setupTestEnv(t)
	code, res := env.doJSON(http.MethodPost, "/api/v1/federated/sub-entities", env.buyerTok, map[string]any{"name": "Branch " + env.buyerOrg[:8]})
	if code != http.StatusCreated {
		t.Fatalf("link subsidiary: %d %v", code, res)
	}
	child := res["child_org_id"].(string)
	t.Cleanup(func() { _, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE id = $1`, child) })
	_, staffTok := env.addMember(child, "analyst")
	_, _, otherTok := env.newOrg("Unrelated", "client")

	code, res = env.doJSON(http.MethodPost, "/api/v1/federated/communications", env.buyerTok, map[string]any{"title": "Turn on two-step sign-in", "body": "Before Friday"})
	if code != http.StatusCreated {
		t.Fatalf("send notice: %d %v", code, res)
	}

	read := func(token, list string) []any {
		t.Helper()
		code, res := env.doJSON(http.MethodGet, "/api/v1/federated/overview", token, nil)
		if code != http.StatusOK {
			t.Fatalf("overview: %d %v", code, res)
		}
		return res[list].([]any)
	}
	for _, c := range []struct {
		who, token     string
		sent, received int
	}{{"parent", env.buyerTok, 1, 0}, {"subsidiary", staffTok, 0, 1}, {"unrelated", otherTok, 0, 0}} {
		if sent, received := len(read(c.token, "communications")), len(read(c.token, "received")); sent != c.sent || received != c.received {
			t.Errorf("%s: sent %d received %d, want %d and %d", c.who, sent, received, c.sent, c.received)
		}
	}
	notice := read(staffTok, "received")[0].(map[string]any)
	if notice["title"] != "Turn on two-step sign-in" || notice["body"] != "Before Friday" || len(notice) != 4 {
		t.Errorf("the subsidiary must get the notice and nothing about the sender, got %v", notice)
	}

	_, inbox := env.doJSON(http.MethodGet, "/api/v1/notifications", staffTok, nil)
	items := inbox["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("subsidiary notifications = %v, want one", items)
	}
	if n := items[0].(map[string]any); n["destination"] != "announcements" || n["title"] != "Notice from your parent company · Turn on two-step sign-in" {
		t.Errorf("notification = %v", n)
	}
	if _, inbox = env.doJSON(http.MethodGet, "/api/v1/notifications", otherTok, nil); len(inbox["items"].([]any)) != 0 {
		t.Errorf("an unrelated organisation was notified: %v", inbox["items"])
	}
}

func TestCommunityListShowsWhenItWasLastUsed(t *testing.T) {
	env := setupTestEnv(t)
	var id string
	if err := env.pool.QueryRow(env.ctx, `INSERT INTO communities (name, sector) VALUES ('Test group ' || gen_random_uuid(), 'Test') RETURNING id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = env.pool.Exec(env.ctx, `DELETE FROM communities WHERE id = $1`, id) })
	group := func() map[string]any {
		t.Helper()
		_, res := env.doJSON(http.MethodGet, "/api/v1/communities", env.buyerTok, nil)
		for _, raw := range res["communities"].([]any) {
			if g := raw.(map[string]any); g["id"] == id {
				return g
			}
		}
		t.Fatalf("group %s is not listed", id)
		return nil
	}
	if g := group(); g["last_post_at"] != nil || g["is_member"] != false {
		t.Errorf("new group = %v", g)
	}
	for _, path := range []string{"/join", "/posts"} {
		if code, res := env.doJSON(http.MethodPost, "/api/v1/communities/"+id+path, env.buyerTok, map[string]any{"title": "Fake invoices", "body": "Check the sender"}); code >= 300 {
			t.Fatalf("%s: %d %v", path, code, res)
		}
	}
	if g := group(); g["last_post_at"] == nil || g["is_member"] != true || g["member_count"] != 1.0 {
		t.Errorf("group after a post = %v", g)
	}
}

func TestLeavingACommunity(t *testing.T) {
	env := setupTestEnv(t)
	var id string
	if err := env.pool.QueryRow(env.ctx, `INSERT INTO communities (name, sector) VALUES ('Test group ' || gen_random_uuid(), 'Test') RETURNING id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = env.pool.Exec(env.ctx, `DELETE FROM communities WHERE id = $1`, id) })
	_, viewerTok := env.addMember(env.buyerOrg, "viewer")
	call := func(method, path, token string, want int) map[string]any {
		t.Helper()
		code, res := env.doJSON(method, "/api/v1/communities/"+id+path, token, map[string]any{"title": "Fake invoices", "body": "Check the sender"})
		if code != want {
			t.Fatalf("%s %s: got %d %v, want %d", method, path, code, res, want)
		}
		return res
	}
	for _, token := range []string{env.buyerTok, env.supTok} {
		call(http.MethodPost, "/join", token, http.StatusOK)
	}
	call(http.MethodPost, "/posts", env.buyerTok, http.StatusCreated)

	call(http.MethodPost, "/leave", viewerTok, http.StatusForbidden)
	call(http.MethodGet, "/posts", env.buyerTok, http.StatusOK)

	call(http.MethodPost, "/leave", env.buyerTok, http.StatusOK)
	call(http.MethodPost, "/leave", env.buyerTok, http.StatusOK)
	call(http.MethodGet, "/posts", env.buyerTok, http.StatusForbidden)
	call(http.MethodPost, "/posts", env.buyerTok, http.StatusForbidden)
	if posts := call(http.MethodGet, "/posts", env.supTok, http.StatusOK)["posts"].([]any); len(posts) != 1 {
		t.Errorf("the other member sees %d posts, want the 1 that was written", len(posts))
	}
	var logged int
	_ = env.pool.QueryRow(env.ctx, `SELECT count(*) FROM audit_logs WHERE org_id = $1 AND action = 'community.left'`, env.buyerOrg).Scan(&logged)
	if logged != 1 {
		t.Errorf("leaving was logged %d times, want 1", logged)
	}

	call(http.MethodPost, "/join", env.buyerTok, http.StatusOK)
	call(http.MethodGet, "/posts", env.buyerTok, http.StatusOK)
}
