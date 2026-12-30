package server

import (
	"net/http"
	"testing"
)

// The reporting totals and the session are each read in one statement. These
// tests pin every field so a mistake in the combined SQL cannot go unnoticed.

func TestExecutiveReportingCountsEachMetric(t *testing.T) {
	env := setupTestEnv(t)
	connA, supplierA := env.createPrivateVendor(env.buyerTok, "Report A")
	connB, _ := env.createPrivateVendor(env.buyerTok, "Report B")
	_, _, otherTok := env.newOrg("Other Client", "client")
	env.createPrivateVendor(otherTok, "Not Mine")

	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := env.pool.Exec(env.ctx, sql, args...); err != nil {
			t.Fatalf("seed: %v\n%s", err, sql)
		}
	}
	exec(`INSERT INTO connections (client_org_id, supplier_org_id, mode) VALUES ($1, $2, 'network_connected')`, env.buyerOrg, env.supOrg)
	exec(`INSERT INTO connections (client_org_id, supplier_org_id, mode)
	      SELECT $1, supplier_org_id, 'declined' FROM connections WHERE client_org_id <> $1 AND mode = 'private_only' LIMIT 1`, env.buyerOrg)
	exec(`INSERT INTO risks (client_org_id, connection_id, name, likelihood, impact, status) VALUES
	      ($1, $2, 'high', 5, 5, 'open'), ($1, $2, 'edge', 3, 5, 'open'), ($1, $2, 'low', 1, 1, 'open'), ($1, $2, 'done', 5, 5, 'closed')`, env.buyerOrg, connA)
	exec(`INSERT INTO remediation_requests (connection_id, title, status) VALUES
	      ($1, 'a', 'open'), ($1, 'b', 'in_progress'), ($1, 'c', 'closed'), ($1, 'd', 'submitted')`, connA)
	exec(`INSERT INTO connection_reviews (connection_id, status, compliance_score) VALUES ($1, 'reviewed', 50), ($2, 'reviewed', 75.5)`, connA, connB)
	exec(`DELETE FROM external_scan_results WHERE asset_id IN (SELECT id FROM external_assets WHERE supplier_org_id = $1)`, supplierA)
	exec(`INSERT INTO external_assets (supplier_org_id, asset_type, value) VALUES ($1, 'domain', 'report.example.test')`, supplierA)
	exec(`INSERT INTO external_scan_results (asset_id, scan_type, grade)
	      SELECT id, t, 'A' FROM external_assets, unnest(ARRAY['tls','ports']) t WHERE supplier_org_id = $1 AND value = 'report.example.test'`, supplierA)

	// Read the scan total the old way: creating a vendor may add scans of its own.
	var scans float64
	if err := env.pool.QueryRow(env.ctx, `SELECT count(*) FROM external_scan_results r JOIN external_assets a ON a.id = r.asset_id
		JOIN connections c ON c.supplier_org_id = a.supplier_org_id WHERE c.client_org_id = $1`, env.buyerOrg).Scan(&scans); err != nil {
		t.Fatal(err)
	}
	if scans < 2 {
		t.Fatalf("expected at least the two seeded scans, got %v", scans)
	}

	code, res := env.doJSON(http.MethodGet, "/api/v1/reporting/executive", env.buyerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("reporting: %d %v", code, res)
	}
	for field, want := range map[string]float64{
		"total_vendors": 4, "private_vendors": 2, "network_vendors": 1,
		"open_risks": 3, "critical_high_risks": 2, "open_remediations": 2,
		"expiring_documents": 0, "completed_scans": scans, "avg_compliance_score": 62.7,
	} {
		if res[field] != want {
			t.Errorf("%s = %v, want %v", field, res[field], want)
		}
	}
}

func TestSessionReportsOrgAndEmailVerification(t *testing.T) {
	env := setupTestEnv(t)
	read := func() (user, org map[string]any) {
		t.Helper()
		code, res := env.doJSON(http.MethodGet, "/api/v1/auth/session", env.buyerTok, nil)
		if code != http.StatusOK {
			t.Fatalf("session: %d %v", code, res)
		}
		return res["user"].(map[string]any), res["active_org"].(map[string]any)
	}
	for _, verified := range []bool{false, true} {
		if _, err := env.pool.Exec(env.ctx, `UPDATE users SET email_verified_at = CASE WHEN $2 THEN NOW() END WHERE id = $1`, env.buyerUser, verified); err != nil {
			t.Fatal(err)
		}
		user, org := read()
		if user["email_verified"] != verified {
			t.Errorf("email_verified = %v, want %v", user["email_verified"], verified)
		}
		if org["id"] != env.buyerOrg || org["org_type"] != "client" || org["name"] == "" || org["domain"] == "" {
			t.Errorf("active_org = %v", org)
		}
	}

	// A user with no organisation still gets a session, so they can create one.
	if _, err := env.pool.Exec(env.ctx, `DELETE FROM org_memberships WHERE user_id = $1`, env.buyerUser); err != nil {
		t.Fatal(err)
	}
	if _, err := env.pool.Exec(env.ctx, `UPDATE sessions SET active_org_id = NULL WHERE user_id = $1`, env.buyerUser); err != nil {
		t.Fatal(err)
	}
	user, org := read()
	if user["id"] != env.buyerUser || user["email_verified"] != true || org["id"] != "" || org["name"] != "" {
		t.Errorf("organisation-less session = %v / %v", user, org)
	}
}

func TestPolicyListCarriesEachPolicysOwnRules(t *testing.T) {
	env := setupTestEnv(t)
	var strict, light string
	if err := env.pool.QueryRow(env.ctx, `SELECT id FROM controls WHERE code = 'D.3'`).Scan(&strict); err != nil {
		t.Fatal(err)
	}
	if err := env.pool.QueryRow(env.ctx, `SELECT id FROM controls WHERE code = 'A.1'`).Scan(&light); err != nil {
		t.Fatal(err)
	}
	for name, rules := range map[string][]map[string]any{
		"With rules": {
			{"control_id": strict, "is_required": true, "threshold": map[string]any{"max_value": 5}, "severity": "critical"},
			{"control_id": light, "is_required": false, "threshold": map[string]any{}, "severity": "low"},
		},
		"Without rules": {},
	} {
		if code, res := env.doJSON(http.MethodPost, "/api/v1/policies", env.buyerTok, map[string]any{"name": name, "rules": rules}); code != http.StatusCreated {
			t.Fatalf("create %s: %d %v", name, code, res)
		}
	}

	code, res := env.doJSON(http.MethodGet, "/api/v1/policies", env.buyerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("list: %d %v", code, res)
	}
	seen := map[string]map[string]any{}
	for _, p := range res["policies"].([]any) {
		policy := p.(map[string]any)
		seen[policy["name"].(string)] = policy
	}
	if rules, ok := seen["Without rules"]["rules"].([]any); !ok || len(rules) != 0 {
		t.Errorf("a policy without rules must list an empty array, got %v", seen["Without rules"]["rules"])
	}
	if got := seen["With rules"]["rule_count"]; got != 2.0 {
		t.Errorf("rule_count = %v, want 2", got)
	}
	byControl := map[string]map[string]any{}
	for _, r := range seen["With rules"]["rules"].([]any) {
		rule := r.(map[string]any)
		byControl[rule["control_id"].(string)] = rule
	}
	if r := byControl[strict]; r == nil || r["is_required"] != true || r["severity"] != "critical" || r["threshold"].(map[string]any)["max_value"] != 5.0 {
		t.Errorf("strict rule = %v", r)
	}
	if r := byControl[light]; r == nil || r["is_required"] != false || r["severity"] != "low" {
		t.Errorf("optional rule = %v", r)
	}
}

func TestThreatListCountsOneReplyPerVendorByStatus(t *testing.T) {
	env := setupTestEnv(t)
	code, res := env.doJSON(http.MethodPost, "/api/v1/threats", env.buyerTok, map[string]any{"title": "Library flaw", "severity": "high", "description": "Are you affected?"})
	if code != http.StatusCreated {
		t.Fatalf("publish: %d %v", code, res)
	}
	threat := res["id"].(string)

	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := env.pool.Exec(env.ctx, sql, args...); err != nil {
			t.Fatalf("seed: %v\n%s", err, sql)
		}
	}
	for name, status := range map[string]string{
		"Threat A": "affected", "Threat B": "investigating", "Threat C": "fixed", "Threat D": "not_affected", "Threat E": "not_affected", "Threat F": "",
	} {
		_, supplier := env.createPrivateVendor(env.buyerTok, name)
		if status != "" {
			exec(`INSERT INTO emerging_threat_responses (threat_id, supplier_org_id, status) VALUES ($1, $2, $3)`, threat, supplier, status)
		}
		if status == "affected" {
			// A second connection to the same vendor must not count its reply twice.
			exec(`INSERT INTO products (supplier_org_id, name) VALUES ($1, 'Second product')`, supplier)
			exec(`INSERT INTO connections (client_org_id, supplier_org_id, product_id, mode)
			      SELECT $1, $2, id, 'private_only' FROM products WHERE supplier_org_id = $2`, env.buyerOrg, supplier)
		}
	}
	// A reply from a vendor this client is not connected to must not be counted.
	_, _, otherTok := env.newOrg("Other Threat Client", "client")
	_, stranger := env.createPrivateVendor(otherTok, "Threat Stranger")
	exec(`INSERT INTO emerging_threat_responses (threat_id, supplier_org_id, status) VALUES ($1, $2, 'affected')`, threat, stranger)

	code, res = env.doJSON(http.MethodGet, "/api/v1/threats", env.buyerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("list: %d %v", code, res)
	}
	var got map[string]any
	for _, x := range res["threats"].([]any) {
		if row := x.(map[string]any); row["id"] == threat {
			got = row
		}
	}
	for field, want := range map[string]float64{
		"affected_count": 1, "investigating_count": 1, "fixed_count": 1, "not_affected_count": 2,
		"responded_count": 5, "total_vendors": 6, "unanswered_count": 1,
	} {
		if got[field] != want {
			t.Errorf("%s = %v, want %v", field, got[field], want)
		}
	}
	// The list and the detail panel must agree.
	code, res = env.doJSON(http.MethodGet, "/api/v1/threats/"+threat+"/metrics", env.buyerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("metrics: %d %v", code, res)
	}
	counts := res["counts"].(map[string]any)
	for status, field := range map[string]string{
		"affected": "affected_count", "investigating": "investigating_count", "fixed": "fixed_count", "not_affected": "not_affected_count", "unanswered": "unanswered_count",
	} {
		if counts[status] != got[field] {
			t.Errorf("metrics %s = %v, list says %v", status, counts[status], got[field])
		}
	}
}
