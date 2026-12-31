package server

import (
	"net/http"
	"testing"

	"github.com/google/uuid"
)

type inviteEnv struct{ *testEnv }

func (e inviteEnv) link(token string, body map[string]any) string {
	e.t.Helper()
	code, res := e.doJSON(http.MethodPost, "/api/v1/invite-links", token, body)
	if code != http.StatusCreated {
		e.t.Fatalf("create link: %d %v", code, res)
	}
	return res["token"].(string)
}

func (e inviteEnv) accept(token, link string, want int) map[string]any {
	e.t.Helper()
	code, res := e.doJSON(http.MethodPost, "/api/v1/invites/"+link+"/accept", token, nil)
	if code != want {
		e.t.Fatalf("accept: got %d %v, want %d", code, res, want)
	}
	return res
}

func (e inviteEnv) signUp(email, link string, vendor bool, want int) map[string]any {
	e.t.Helper()
	body := map[string]any{"email": email, "password": "Harbour-94-lantern", "full_name": "Ida Holm", "invite_token": link, "org_type": "client"}
	if vendor {
		body["org_type"], body["org_name"] = "supplier", "Holm "+uuid.NewString()[:8]
	}
	code, res := e.doJSON(http.MethodPost, "/api/v1/auth/register", "", body)
	if code != want {
		e.t.Fatalf("sign up: got %d %v, want %d", code, res, want)
	}
	e.t.Cleanup(func() {
		_, _ = e.pool.Exec(e.ctx, `DELETE FROM organisations WHERE id IN (SELECT m.org_id FROM org_memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1 AND m.role = 'owner')`, email)
		_, _ = e.pool.Exec(e.ctx, `DELETE FROM users WHERE email = $1`, email)
	})
	return res
}

func (e inviteEnv) count(sql string, args ...any) (n int) {
	e.t.Helper()
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		e.t.Fatalf("count: %v", err)
	}
	return
}

func newEmail() string { return "ida." + uuid.NewString()[:8] + "@example.test" }

// A link for one person and a link for many both let new people sign up.
func TestSigningUpWithAnInviteLink(t *testing.T) {
	env := inviteEnv{setupTestEnv(t)}
	for _, many := range []bool{false, true} {
		team := env.link(env.buyerTok, map[string]any{"purpose": "org_member", "role": "analyst", "multi_use": many})
		res := env.signUp(newEmail(), team, false, http.StatusCreated)
		if res["organisation"] != nil {
			t.Errorf("many=%v: a teammate got a company of their own: %v", many, res["organisation"])
		}
		vendor := env.link(env.buyerTok, map[string]any{"purpose": "vendor_connect", "multi_use": many})
		if res = env.signUp(newEmail(), vendor, true, http.StatusCreated); res["organisation"] == nil {
			t.Errorf("many=%v: a vendor got no company", many)
		}
	}
}

func TestSigningUpWithALinkThatCannotBeUsed(t *testing.T) {
	env := inviteEnv{setupTestEnv(t)}
	email := newEmail()
	locked := env.link(env.buyerTok, map[string]any{"purpose": "org_member", "target_email": email})
	env.signUp(newEmail(), locked, false, http.StatusForbidden)
	env.signUp(newEmail(), "cminv_unknown", false, http.StatusGone)
	env.signUp(email, locked, false, http.StatusCreated)

	revoked := env.link(env.buyerTok, map[string]any{"purpose": "org_member"})
	if _, err := env.pool.Exec(env.ctx, `UPDATE invite_links SET revoked_at = NOW() WHERE org_id = $1`, env.buyerOrg); err != nil {
		t.Fatal(err)
	}
	other := newEmail()
	env.signUp(other, revoked, false, http.StatusGone)
	if n := env.count(`SELECT count(*) FROM users WHERE email = $1`, other); n != 0 {
		t.Errorf("a refused sign-up left an account behind")
	}
}

func TestJoiningATeamTwiceKeepsRoleAndLink(t *testing.T) {
	env := inviteEnv{setupTestEnv(t)}
	link := env.link(env.buyerTok, map[string]any{"purpose": "org_member", "role": "viewer"})
	env.accept(env.buyerTok, link, http.StatusOK) // The owner opens their own link.
	if n := env.count(`SELECT count(*) FROM org_memberships WHERE org_id = $1 AND user_id = $2 AND role = 'owner'`, env.buyerOrg, env.buyerUser); n != 1 {
		t.Errorf("the owner's role changed")
	}
	env.accept(env.supTok, link, http.StatusOK) // The link still works for a new person.
	if n := env.count(`SELECT count(*) FROM org_memberships WHERE org_id = $1 AND user_id = $2 AND role = 'viewer'`, env.buyerOrg, env.supUser); n != 1 {
		t.Errorf("the invited person did not join")
	}
	_, _, late := env.newOrg("late", "client")
	env.accept(late, link, http.StatusGone)
}

func TestWhoCanConnectACompanyWithALink(t *testing.T) {
	env := inviteEnv{setupTestEnv(t)}
	connected := func(org string) int {
		return env.count(`SELECT count(*) FROM connections WHERE client_org_id = $1 AND supplier_org_id = $2 AND mode = 'network_connected'`, env.buyerOrg, org)
	}
	orgType := func(org string) (s string) {
		_ = env.pool.QueryRow(env.ctx, `SELECT org_type FROM organisations WHERE id = $1`, org).Scan(&s)
		return
	}
	link := env.link(env.buyerTok, map[string]any{"purpose": "vendor_connect"})

	_, viewer := env.addMember(env.supOrg, "viewer")
	env.accept(viewer, link, http.StatusForbidden)
	clientOrg, _, clientOwner := env.newOrg("only-buys", "client")
	_, clientAnalyst := env.addMember(clientOrg, "analyst")
	env.accept(clientAnalyst, link, http.StatusForbidden)
	if connected(env.supOrg)+connected(clientOrg) != 0 || orgType(clientOrg) != "client" {
		t.Fatalf("a refused person still changed something")
	}

	_, analyst := env.addMember(env.supOrg, "analyst")
	env.accept(analyst, link, http.StatusOK)
	if connected(env.supOrg) != 1 {
		t.Errorf("an analyst of a vendor could not connect it")
	}
	second := env.link(env.buyerTok, map[string]any{"purpose": "vendor_connect"})
	env.accept(clientOwner, second, http.StatusOK)
	if connected(clientOrg) != 1 || orgType(clientOrg) != "both" {
		t.Errorf("an owner could not connect their company as a vendor")
	}
}

func TestInviteLinkPolicyMustBeYourOwn(t *testing.T) {
	env := inviteEnv{setupTestEnv(t)}
	otherOrg, _, _ := env.newOrg("other", "client")
	var foreign string
	if err := env.pool.QueryRow(env.ctx, `INSERT INTO policies (client_org_id, name) VALUES ($1, 'Secret project policy') RETURNING id`, otherOrg).Scan(&foreign); err != nil {
		t.Fatal(err)
	}
	if code, res := env.doJSON(http.MethodPost, "/api/v1/invite-links", env.buyerTok, map[string]any{"purpose": "vendor_connect", "policy_id": foreign}); code != http.StatusBadRequest {
		t.Errorf("another company's policy: got %d %v, want 400", code, res)
	}
}
