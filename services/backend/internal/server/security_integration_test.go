package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/pquerna/otp"
	"github.com/pquerna/otp/totp"

	"chainmark/backend/internal/crypto"
)

// Regression tests for the December 2026 security audit. Each test replays an
// attack that used to succeed and asserts it is now refused.

// newOrg creates an extra organisation with an owner session and cleans it up.
func (e *testEnv) newOrg(label, orgType string) (orgID, userID, token string) {
	e.t.Helper()
	suffix := uuid.NewString()[:8]
	orgID, userID, token = e.createOrgUser(label+" "+suffix, label+"-"+suffix+"@example.test", orgType)
	e.t.Cleanup(func() {
		_, _ = e.pool.Exec(e.ctx, `DELETE FROM organisations WHERE id = $1`, orgID)
		_, _ = e.pool.Exec(e.ctx, `DELETE FROM users WHERE id = $1`, userID)
	})
	return
}

// addMember adds a new user with role to orgID and returns a session token.
func (e *testEnv) addMember(orgID, role string) (userID, token string) {
	e.t.Helper()
	email := "member-" + uuid.NewString()[:8] + "@example.test"
	hash, _ := crypto.HashPassword("TestPass123!")
	if err := e.pool.QueryRow(e.ctx, `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Team Member') RETURNING id`, email, hash).Scan(&userID); err != nil {
		e.t.Fatalf("create member: %v", err)
	}
	e.t.Cleanup(func() { _, _ = e.pool.Exec(e.ctx, `DELETE FROM users WHERE id = $1`, userID) })
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO org_memberships (org_id, user_id, role) VALUES ($1, $2, $3)`, orgID, userID, role); err != nil {
		e.t.Fatalf("create membership: %v", err)
	}
	token, _ = crypto.RandomToken(32)
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, expires_at) VALUES ($1, $2, $3, TRUE, $4)`,
		userID, orgID, crypto.SHA256Hex(token), time.Now().UTC().Add(time.Hour)); err != nil {
		e.t.Fatalf("create session: %v", err)
	}
	return
}

func (e *testEnv) doRaw(req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	e.srv.ServeHTTP(rec, req)
	return rec
}

func (e *testEnv) createPrivateVendor(token, name string) (connID, supplierID string) {
	e.t.Helper()
	code, res := e.doJSON(http.MethodPost, "/api/v1/vendors/private", token, map[string]any{"name": name, "domain": "private-" + uuid.NewString()[:6] + ".example.test"})
	if code != http.StatusCreated {
		e.t.Fatalf("create private vendor: %d %v", code, res)
	}
	return res["connection_id"].(string), res["supplier_org_id"].(string)
}

func TestMergeRequestCannotHijackAnotherClientsConnection(t *testing.T) {
	env := setupTestEnv(t)
	connA, privateVendor := env.createPrivateVendor(env.buyerTok, "Acme Private")
	attackerOrg, _, attackerTok := env.newOrg("Attacker", "both")

	// The original attack: a stranger merges a client's private vendor into itself.
	if code, res := env.doJSON(http.MethodPost, "/api/v1/merge-requests", attackerTok, map[string]any{
		"source_org_id": privateVendor, "target_org_id": attackerOrg,
	}); code != http.StatusNotFound {
		t.Fatalf("merging someone else's private record: want 404, got %d %v", code, res)
	}

	// Connect the buyer to the network supplier.
	if code, res := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{"existing_supplier_id": env.supOrg, "standard_policy": true}); code != http.StatusCreated {
		t.Fatalf("invite: %d %v", code, res)
	}

	// A stranger with no connection to the supplier cannot merge it into a
	// third organisation.
	otherOrg, _, otherTok := env.newOrg("Shell", "supplier")
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/merge-requests", attackerTok, map[string]any{
		"source_org_id": env.supOrg, "target_org_id": otherOrg,
	}); code != http.StatusForbidden {
		t.Fatalf("unconnected merge request: want 403, got %d", code)
	}

	// Claiming the supplier as a duplicate of the attacker needs the supplier's
	// consent: the attacker cannot approve its own claim, nor can a bystander.
	code, res := env.doJSON(http.MethodPost, "/api/v1/merge-requests", attackerTok, map[string]any{
		"source_org_id": env.supOrg, "target_org_id": attackerOrg, "detection_reason": "we are them",
	})
	if code != http.StatusCreated {
		t.Fatalf("target-initiated merge request: %d %v", code, res)
	}
	mergeID := res["id"].(string)
	if res["approver_org_id"] != env.supOrg {
		t.Fatalf("approver should be the claimed supplier, got %v", res["approver_org_id"])
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/merge-requests/"+mergeID+"/resolve", attackerTok, map[string]any{"decision": "approved"}); code != http.StatusForbidden {
		t.Fatalf("self-approval: want 403, got %d", code)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/merge-requests/"+mergeID+"/resolve", env.buyerTok, map[string]any{"decision": "approved"}); code != http.StatusForbidden {
		t.Fatalf("third-party approval: want 403, got %d", code)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/merge-requests/"+mergeID+"/resolve", env.supTok, map[string]any{"decision": "rejected"}); code != http.StatusOK {
		t.Fatalf("supplier rejects claim: want 200, got %d", code)
	}

	// Once connected, a client may point its own connection at another record.
	// Approval by the target moves only that client's connection, never the buyer's.
	if code, res := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", attackerTok, map[string]any{"existing_supplier_id": env.supOrg, "standard_policy": true}); code != http.StatusCreated {
		t.Fatalf("attacker invite: %d %v", code, res)
	}
	code, res = env.doJSON(http.MethodPost, "/api/v1/merge-requests", attackerTok, map[string]any{"source_org_id": env.supOrg, "target_org_id": otherOrg})
	if code != http.StatusCreated {
		t.Fatalf("client merge request: %d %v", code, res)
	}
	code, res = env.doJSON(http.MethodPost, "/api/v1/merge-requests/"+res["id"].(string)+"/resolve", otherTok, map[string]any{"decision": "approved"})
	if code != http.StatusOK || res["moved_connections"] != float64(1) {
		t.Fatalf("client merge approval: %d %v", code, res)
	}

	// Requests created before the fix carry no requester and can only be rejected.
	var legacyID string
	if err := env.pool.QueryRow(env.ctx, `INSERT INTO merge_requests (source_org_id, target_org_id, detection_reason) VALUES ($1, $2, 'legacy') RETURNING id`, env.supOrg, otherOrg).Scan(&legacyID); err != nil {
		t.Fatalf("seed legacy merge request: %v", err)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/merge-requests/"+legacyID+"/resolve", otherTok, map[string]any{"decision": "approved"}); code != http.StatusConflict {
		t.Fatalf("legacy approval: want 409, got %d", code)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/merge-requests/"+legacyID+"/resolve", otherTok, map[string]any{"decision": "rejected"}); code != http.StatusOK {
		t.Fatalf("legacy rejection: want 200, got %d", code)
	}

	var buyerSupplier string
	if err := env.pool.QueryRow(env.ctx, `SELECT supplier_org_id FROM connections WHERE client_org_id = $1 AND supplier_org_id IN ($2, $3) AND product_id IS NULL`, env.buyerOrg, env.supOrg, otherOrg).Scan(&buyerSupplier); err != nil || buyerSupplier != env.supOrg {
		t.Fatalf("buyer's connection moved: supplier=%s err=%v", buyerSupplier, err)
	}
	var privateStill string
	if err := env.pool.QueryRow(env.ctx, `SELECT supplier_org_id FROM connections WHERE id = $1`, connA).Scan(&privateStill); err != nil || privateStill != privateVendor {
		t.Fatalf("private connection moved: %s %v", privateStill, err)
	}

	// Analysts cannot request merges.
	_, analystTok := env.addMember(env.buyerOrg, "analyst")
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/merge-requests", analystTok, map[string]any{"source_org_id": privateVendor, "target_org_id": env.supOrg}); code != http.StatusForbidden {
		t.Fatalf("analyst merge request: want 403, got %d", code)
	}
}

func totpAt(t *testing.T, secret string, at time.Time) string {
	t.Helper()
	code, err := totp.GenerateCodeCustom(secret, at, totp.ValidateOpts{Period: 30, Digits: otp.DigitsSix, Algorithm: otp.AlgorithmSHA1})
	if err != nil {
		t.Fatalf("generate code: %v", err)
	}
	return code
}

func TestMFAIsEnforcedAtLogin(t *testing.T) {
	env := setupTestEnv(t)
	var email string
	_ = env.pool.QueryRow(env.ctx, `SELECT email FROM users WHERE id = $1`, env.buyerUser).Scan(&email)

	// A second, pre-existing session should be signed out when MFA turns on.
	otherTok, _ := crypto.RandomToken(32)
	_, _ = env.pool.Exec(env.ctx, `INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, expires_at) VALUES ($1, $2, $3, TRUE, $4)`,
		env.buyerUser, env.buyerOrg, crypto.SHA256Hex(otherTok), time.Now().Add(time.Hour))

	code, res := env.doJSON(http.MethodPost, "/api/v1/auth/mfa/totp/setup", env.buyerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("setup: %d %v", code, res)
	}
	secret := res["secret"].(string)
	var enabled bool
	_ = env.pool.QueryRow(env.ctx, `SELECT mfa_enabled FROM users WHERE id = $1`, env.buyerUser).Scan(&enabled)
	if enabled {
		t.Fatal("setup alone must not enable MFA")
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/mfa/totp/verify", env.buyerTok, map[string]string{"code": "000000"}); code != http.StatusUnauthorized {
		t.Fatalf("wrong code accepted: %d", code)
	}
	if code, res := env.doJSON(http.MethodPost, "/api/v1/auth/mfa/totp/verify", env.buyerTok, map[string]string{"code": totpAt(t, secret, time.Now())}); code != http.StatusOK {
		t.Fatalf("verify: %d %v", code, res)
	}
	if code, _ := env.doJSON(http.MethodGet, "/api/v1/connections", otherTok, nil); code != http.StatusUnauthorized {
		t.Fatalf("pre-MFA session still valid: %d", code)
	}

	countSessions := func() int {
		var n int
		_ = env.pool.QueryRow(env.ctx, `SELECT count(*) FROM sessions WHERE user_id = $1`, env.buyerUser).Scan(&n)
		return n
	}
	before := countSessions()

	// The original bypass: password only.
	code, res = env.doJSON(http.MethodPost, "/api/v1/auth/login", "", map[string]string{"email": email, "password": "TestPass123!"})
	if code != http.StatusUnauthorized || res["mfa_required"] != true {
		t.Fatalf("login without code: want 401 mfa_required, got %d %v", code, res)
	}
	if countSessions() != before {
		t.Fatal("login without MFA code created a session")
	}

	next := totpAt(t, secret, time.Now().Add(30*time.Second))
	if code, res := env.doJSON(http.MethodPost, "/api/v1/auth/login", "", map[string]string{"email": email, "password": "TestPass123!", "totp_code": next}); code != http.StatusOK {
		t.Fatalf("login with code: %d %v", code, res)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/login", "", map[string]string{"email": email, "password": "TestPass123!", "totp_code": next}); code != http.StatusUnauthorized {
		t.Fatalf("replayed TOTP code accepted: %d", code)
	}

	// A legacy half-authenticated session can only read its state or finish MFA.
	legacyTok, _ := crypto.RandomToken(32)
	_, _ = env.pool.Exec(env.ctx, `INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, expires_at) VALUES ($1, $2, $3, FALSE, $4)`,
		env.buyerUser, env.buyerOrg, crypto.SHA256Hex(legacyTok), time.Now().Add(time.Hour))
	if code, res := env.doJSON(http.MethodGet, "/api/v1/connections", legacyTok, nil); code != http.StatusUnauthorized || res["mfa_required"] != true {
		t.Fatalf("unverified session reached data: %d %v", code, res)
	}
	if code, _ := env.doJSON(http.MethodGet, "/api/v1/auth/session", legacyTok, nil); code != http.StatusOK {
		t.Fatalf("unverified session cannot read its state: %d", code)
	}

	// Replacing the authenticator needs a current code.
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/mfa/totp/setup", env.buyerTok, nil); code != http.StatusForbidden {
		t.Fatalf("rotation without current code: want 403, got %d", code)
	}
}

func TestAPIKeyRoleIsCappedAndScoped(t *testing.T) {
	env := setupTestEnv(t)
	analystID, analystTok := env.addMember(env.buyerOrg, "analyst")
	viewerID, _ := env.addMember(env.buyerOrg, "viewer")

	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/api-keys", analystTok, map[string]string{"name": "escalate", "role": "admin"}); code != http.StatusForbidden {
		t.Fatalf("analyst minted admin key: %d", code)
	}
	code, res := env.doJSON(http.MethodPost, "/api/v1/auth/api-keys", analystTok, map[string]string{"name": "ci"})
	if code != http.StatusCreated || res["role"] != "analyst" {
		t.Fatalf("analyst default key: %d %v", code, res)
	}
	key := res["api_key"].(string)

	// The original escalation: an analyst's key inviting admins and promoting users.
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/org/users/invite", key, map[string]string{"email": "nobody@example.test", "role": "admin"}); code != http.StatusForbidden {
		t.Fatalf("analyst key invited a user: %d", code)
	}
	if code, _ := env.doJSON(http.MethodPatch, "/api/v1/org/users/"+viewerID+"/role", key, map[string]string{"role": "admin"}); code != http.StatusForbidden {
		t.Fatalf("analyst key changed a role: %d", code)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/api-keys", key, map[string]string{"name": "child"}); code != http.StatusForbidden {
		t.Fatalf("key minted another key: %d", code)
	}
	if code, _ := env.doJSON(http.MethodGet, "/api/v1/connections", key, nil); code != http.StatusOK {
		t.Fatalf("analyst key read: %d", code)
	}

	// Read-only keys cannot write.
	code, res = env.doJSON(http.MethodPost, "/api/v1/auth/api-keys", env.buyerTok, map[string]string{"name": "dashboards", "role": "viewer"})
	if code != http.StatusCreated {
		t.Fatalf("viewer key: %d %v", code, res)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/policies", res["api_key"].(string), map[string]any{"name": "x"}); code != http.StatusForbidden {
		t.Fatalf("viewer key wrote: %d", code)
	}

	// A key dies with its creator's membership.
	_, _ = env.pool.Exec(env.ctx, `DELETE FROM org_memberships WHERE org_id = $1 AND user_id = $2`, env.buyerOrg, analystID)
	if code, _ := env.doJSON(http.MethodGet, "/api/v1/connections", key, nil); code != http.StatusUnauthorized {
		t.Fatalf("key outlived its creator's membership: %d", code)
	}
}

func TestCrossTenantResourceAccessIsRefused(t *testing.T) {
	env := setupTestEnv(t)
	connA, privateVendor := env.createPrivateVendor(env.buyerTok, "Globex Private")
	_, _, attackerTok := env.newOrg("Intruder", "client")

	var assetID string
	if err := env.pool.QueryRow(env.ctx, `SELECT id FROM external_assets WHERE supplier_org_id = $1 LIMIT 1`, privateVendor).Scan(&assetID); err != nil {
		t.Fatalf("seed asset: %v", err)
	}
	var findingID, remediationID string
	_ = env.pool.QueryRow(env.ctx, `INSERT INTO ai_review_findings (connection_id, finding_type, summary_text) VALUES ($1, 'gap', 'missing MFA') RETURNING id`, connA).Scan(&findingID)
	_ = env.pool.QueryRow(env.ctx, `INSERT INTO remediation_requests (connection_id, title, description) VALUES ($1, 'Fix MFA', 'Enforce MFA') RETURNING id`, connA).Scan(&remediationID)

	cases := []struct {
		name, method, path string
		body               any
		want               int
	}{
		{"trust centre fetch on another client's private vendor", http.MethodPost, "/api/v1/vendors/" + privateVendor + "/trust-centre/fetch", map[string]string{"url": "https://example.com"}, http.StatusForbidden},
		{"scan another client's asset", http.MethodPost, "/api/v1/external-monitoring/assets/" + assetID + "/scan-now", nil, http.StatusNotFound},
		{"add asset to another client's private vendor", http.MethodPost, "/api/v1/external-monitoring/assets", map[string]any{"supplier_org_id": privateVendor, "value": "example.com"}, http.StatusForbidden},
		{"list another client's private vendor assets", http.MethodGet, "/api/v1/external-monitoring/assets?supplier_org_id=" + privateVendor, nil, http.StatusForbidden},
		{"feedback on another client's AI finding", http.MethodPost, "/api/v1/ai/findings/" + findingID + "/feedback", map[string]string{"feedback": "dismissed"}, http.StatusNotFound},
		{"federate another client as a sub-entity", http.MethodPost, "/api/v1/federated/sub-entities", map[string]string{"child_org_id": env.buyerOrg}, http.StatusForbidden},
		{"push another client's remediation to Jira", http.MethodPost, "/api/v1/remediations/" + remediationID + "/push-jira", nil, http.StatusNotFound},
		{"open a risk on another client's connection", http.MethodPost, "/api/v1/risks", map[string]any{"connection_id": connA, "name": "spoofed"}, http.StatusNotFound},
		{"point a critical-supplier edge at another client's private record", http.MethodPost, "/api/v1/own-critical-suppliers", map[string]any{"supplier_org_id": privateVendor}, http.StatusBadRequest},
	}
	for _, c := range cases {
		if code, res := env.doJSON(c.method, c.path, attackerTok, c.body); code != c.want {
			t.Errorf("%s: want %d, got %d %v", c.name, c.want, code, res)
		}
	}

	if _, res := env.doJSON(http.MethodGet, "/api/v1/vendors/"+privateVendor+"/trust-centre", attackerTok, nil); res["found"] != false {
		t.Errorf("another client's private trust centre was readable: %v", res)
	}
	var fb *string
	_ = env.pool.QueryRow(env.ctx, `SELECT analyst_feedback FROM ai_review_findings WHERE id = $1`, findingID).Scan(&fb)
	if fb != nil {
		t.Errorf("finding feedback was changed cross-tenant: %v", *fb)
	}
	var parents int
	_ = env.pool.QueryRow(env.ctx, `SELECT count(*) FROM federated_sub_entities WHERE child_org_id = $1`, env.buyerOrg).Scan(&parents)
	if parents != 0 {
		t.Errorf("victim was federated under an attacker")
	}

	// The owner can still do all of this on its own record.
	if code, res := env.doJSON(http.MethodPost, "/api/v1/ai/findings/"+findingID+"/feedback", env.buyerTok, map[string]string{"feedback": "accepted"}); code != http.StatusOK {
		t.Errorf("owner feedback: %d %v", code, res)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/ai/findings/"+findingID+"/feedback", env.buyerTok, map[string]string{"feedback": "TAMPERED"}); code != http.StatusBadRequest {
		t.Errorf("invalid feedback value: want 400, got %d", code)
	}
}

func TestViewerAndAnalystCannotChangeOrgWideSettings(t *testing.T) {
	env := setupTestEnv(t)
	_, analystTok := env.addMember(env.buyerOrg, "analyst")
	for _, c := range []struct {
		method, path string
		body         any
	}{
		{http.MethodPatch, "/api/v1/org", map[string]any{"ai_enabled": false}},
		{http.MethodPut, "/api/v1/sso/config", map[string]any{"issuer_or_metadata": "https://idp.example.com"}},
		{http.MethodPut, "/api/v1/integrations/slack", map[string]any{"config": map[string]string{"webhook_url": "https://hooks.slack.com/services/x"}}},
		{http.MethodPost, "/api/v1/webhooks", map[string]string{"target_url": "https://example.com/hook"}},
		{http.MethodPost, "/api/v1/federated/communications", map[string]string{"title": "t", "body": "b"}},
	} {
		if code, _ := env.doJSON(c.method, c.path, analystTok, c.body); code != http.StatusForbidden {
			t.Errorf("analyst %s %s: want 403, got %d", c.method, c.path, code)
		}
	}
}

func TestInviteNeverAutoMergesOnNameAlone(t *testing.T) {
	env := setupTestEnv(t)
	var supName string
	_ = env.pool.QueryRow(env.ctx, `SELECT name FROM organisations WHERE id = $1`, env.supOrg).Scan(&supName)
	code, res := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{"name": supName, "standard_policy": true})
	if code != http.StatusCreated {
		t.Fatalf("invite by name: %d %v", code, res)
	}
	if res["supplier_org_id"] == env.supOrg {
		t.Fatal("invite matched an existing organisation on name alone")
	}
	if hint, _ := res["duplicate_hint"].(string); hint == "" {
		t.Fatal("expected a duplicate hint for the similar name")
	}
	_, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE id = $1`, res["supplier_org_id"])
}

func TestPasswordResetIsSingleUseAndEndsSessions(t *testing.T) {
	env := setupTestEnv(t)
	var email string
	_ = env.pool.QueryRow(env.ctx, `SELECT email FROM users WHERE id = $1`, env.buyerUser).Scan(&email)

	if code, res := env.doJSON(http.MethodPost, "/api/v1/auth/password/forgot", "", map[string]string{"email": "nobody-" + uuid.NewString()[:6] + "@example.test"}); code != http.StatusOK || res["ok"] != true {
		t.Fatalf("forgot for unknown email must look identical: %d %v", code, res)
	}
	raw, err := env.srv.issueUserToken(env.ctx, env.buyerUser, tokenPurposePasswordReset, time.Hour)
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/password/reset", "", map[string]string{"token": raw, "password": "password123"}); code != http.StatusBadRequest {
		t.Fatalf("common password accepted: %d", code)
	}
	if code, res := env.doJSON(http.MethodPost, "/api/v1/auth/password/reset", "", map[string]string{"token": raw, "password": "Harbour-Lantern-58"}); code != http.StatusOK {
		t.Fatalf("reset: %d %v", code, res)
	}
	if code, _ := env.doJSON(http.MethodGet, "/api/v1/connections", env.buyerTok, nil); code != http.StatusUnauthorized {
		t.Fatalf("old session survived reset: %d", code)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/password/reset", "", map[string]string{"token": raw, "password": "Another-Lantern-77"}); code != http.StatusBadRequest {
		t.Fatalf("reset token reused: %d", code)
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/login", "", map[string]string{"email": email, "password": "Harbour-Lantern-58"}); code != http.StatusOK {
		t.Fatalf("login with new password: %d", code)
	}
}

func TestEmailVerificationToken(t *testing.T) {
	env := setupTestEnv(t)
	id := uuid.NewString()
	code, res := env.doJSON(http.MethodPost, "/api/v1/auth/register", "", map[string]any{
		"org_type": "client", "org_name": "Verify " + id[:6], "email": id + "@example.test", "full_name": "New Person", "password": "Quiet-Orchard-41",
	})
	if code != http.StatusCreated {
		t.Fatalf("register: %d %v", code, res)
	}
	userID := res["user"].(map[string]any)["id"].(string)
	orgID := res["organisation"].(map[string]any)["id"].(string)
	t.Cleanup(func() {
		_, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE id = $1`, orgID)
		_, _ = env.pool.Exec(env.ctx, `DELETE FROM users WHERE id = $1`, userID)
	})
	var verified bool
	_ = env.pool.QueryRow(env.ctx, `SELECT email_verified_at IS NOT NULL FROM users WHERE id = $1`, userID).Scan(&verified)
	if verified {
		t.Fatal("new account must start unverified")
	}
	raw, _ := env.srv.issueUserToken(env.ctx, userID, tokenPurposeEmailVerify, time.Hour)
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/email/verify", "", map[string]string{"token": raw}); code != http.StatusOK {
		t.Fatalf("verify: %d", code)
	}
	_ = env.pool.QueryRow(env.ctx, `SELECT email_verified_at IS NOT NULL FROM users WHERE id = $1`, userID).Scan(&verified)
	if !verified {
		t.Fatal("email not marked verified")
	}
	if code, _ := env.doJSON(http.MethodPost, "/api/v1/auth/email/verify", "", map[string]string{"token": raw}); code != http.StatusBadRequest {
		t.Fatalf("verification token reused: %d", code)
	}
}

func TestJiraInboundWebhookIsPerOrganisation(t *testing.T) {
	env := setupTestEnv(t)
	connA, _ := env.createPrivateVendor(env.buyerTok, "Initech Private")
	var openID, submittedID string
	_ = env.pool.QueryRow(env.ctx, `INSERT INTO remediation_requests (connection_id, title, description, status, jira_issue_key) VALUES ($1, 'Patch', 'Patch it', 'open', 'SEC-77') RETURNING id`, connA).Scan(&openID)
	_ = env.pool.QueryRow(env.ctx, `INSERT INTO remediation_requests (connection_id, title, description, status, jira_issue_key) VALUES ($1, 'Rotate', 'Rotate keys', 'submitted', 'SEC-77') RETURNING id`, connA).Scan(&submittedID)

	post := func(secret string) int {
		body, _ := json.Marshal(map[string]any{"issue": map[string]any{"key": "SEC-77", "fields": map[string]any{"status": map[string]string{"name": "Done"}}}})
		req := httptest.NewRequest(http.MethodPost, "/api/v1/integrations/jira/webhook", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Chainmark-Jira-Secret", secret)
		return env.doRaw(req).Code
	}
	if code := post("cmjira_not-a-real-secret"); code != http.StatusUnauthorized {
		t.Fatalf("unknown secret accepted: %d", code)
	}

	if code, res := env.doJSON(http.MethodPut, "/api/v1/integrations/jira", env.buyerTok, map[string]any{"config": map[string]string{"project_key": "SEC"}, "enabled": true}); code != http.StatusOK {
		t.Fatalf("save jira: %d %v", code, res)
	}
	code, res := env.doJSON(http.MethodPost, "/api/v1/integrations/jira/inbound-secret", env.buyerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("rotate secret: %d %v", code, res)
	}
	if code := post(res["secret"].(string)); code != http.StatusOK {
		t.Fatalf("own secret rejected: %d", code)
	}
	statusOf := func(id string) string {
		var st string
		_ = env.pool.QueryRow(env.ctx, `SELECT status FROM remediation_requests WHERE id = $1`, id).Scan(&st)
		return st
	}
	if st := statusOf(openID); st != "open" {
		t.Fatalf("an open remediation jumped to %q; only submitted ones may be verified", st)
	}
	if st := statusOf(submittedID); st != "verified" {
		t.Fatalf("submitted remediation not verified by Done transition: %q", st)
	}
}

func TestCORSDoesNotTrustEveryVercelApp(t *testing.T) {
	env := setupTestEnv(t)
	req := httptest.NewRequest(http.MethodOptions, "/api/v1/auth/session", nil)
	req.Header.Set("Origin", "https://evil-attacker.vercel.app")
	req.Header.Set("Access-Control-Request-Method", "GET")
	if got := env.doRaw(req).Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("arbitrary *.vercel.app origin allowed: %q", got)
	}
}
