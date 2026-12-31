package server

import (
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
)

// Requests sent to an address wait until its owner has confirmed the address.
func TestEmailInvitesReachTheVendorOnlyAfterConfirming(t *testing.T) {
	env := inviteEnv{setupTestEnv(t)}
	email := newEmail()
	invite := func(token, name string) string {
		t.Helper()
		code, res := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", token, map[string]any{"name": name, "invite_email": email})
		if code != http.StatusCreated {
			t.Fatalf("invite: %d %v", code, res)
		}
		t.Cleanup(func() {
			_, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE id = $1`, res["supplier_org_id"])
		})
		return res["connection_id"].(string)
	}
	supplierOf := func(conn string) (org string) {
		if err := env.pool.QueryRow(env.ctx, `SELECT supplier_org_id FROM connections WHERE id = $1`, conn).Scan(&org); err != nil {
			t.Fatal(err)
		}
		return
	}

	newer := invite(env.buyerTok, "Holm typed "+uuid.NewString()[:8])
	// An older open request from the same client, to another record it typed in.
	var older, typed string
	if err := env.pool.QueryRow(env.ctx, `INSERT INTO organisations (name, slug, normalized_name, org_type) VALUES ('Holm old', $1, 'holm old', 'supplier') RETURNING id`, "holm-"+uuid.NewString()[:8]).Scan(&typed); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE id = $1`, typed) })
	if err := env.pool.QueryRow(env.ctx, `INSERT INTO connections (client_org_id, supplier_org_id, mode, invite_email, invited_at) VALUES ($1, $2, 'network_invited', $3, NOW() - INTERVAL '5 days') RETURNING id`, env.buyerOrg, typed, email).Scan(&older); err != nil {
		t.Fatal(err)
	}
	_, _, otherTok := env.newOrg("second-client", "client")
	second := invite(otherTok, "Holm typed "+uuid.NewString()[:8])
	// A request to a company that already has people stays there, whatever email it carries.
	taken := ""
	if err := env.pool.QueryRow(env.ctx, `INSERT INTO connections (client_org_id, supplier_org_id, mode, invite_email, invited_at) VALUES ($1, $2, 'network_invited', $3, NOW()) RETURNING id`, env.buyerOrg, env.supOrg, email).Scan(&taken); err != nil {
		t.Fatal(err)
	}

	res := env.signUp(email, env.link(env.buyerTok, map[string]any{"purpose": "vendor_connect"}), true, http.StatusCreated)
	org := res["organisation"].(map[string]any)["id"].(string)
	user := res["user"].(map[string]any)["id"].(string)
	if supplierOf(newer) == org || supplierOf(second) == org {
		t.Fatal("an address nobody confirmed received its requests")
	}

	raw, err := env.srv.issueUserToken(env.ctx, user, tokenPurposeEmailVerify, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if code, res := env.doJSON(http.MethodPost, "/api/v1/auth/email/verify", "", map[string]string{"token": raw}); code != http.StatusOK {
		t.Fatalf("verify: %d %v", code, res)
	}
	if supplierOf(newer) != org || supplierOf(second) != org {
		t.Error("after confirming, the vendor did not get its requests")
	}
	if supplierOf(older) == org {
		t.Error("an older request from the same client was moved as well")
	}
	if supplierOf(taken) != env.supOrg {
		t.Error("a request to an existing company was taken over")
	}
	if n := env.count(`SELECT count(*) FROM notifications n JOIN org_memberships m ON m.id = n.membership_id WHERE m.org_id = $1 AND n.destination = 'requests'`, org); n != 2 {
		t.Errorf("notifications for the vendor = %d, want 2", n)
	}
}
