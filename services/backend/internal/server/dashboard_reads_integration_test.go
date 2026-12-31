package server

import (
	"fmt"
	"net/http"
	"testing"

	"chainmark/backend/internal/scoring"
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
	// A review that is still in progress does not make a vendor reviewed.
	exec(`INSERT INTO connection_reviews (connection_id, status, compliance_score) SELECT id, 'in_review', 62.7 FROM connections WHERE client_org_id = $1 AND mode = 'network_connected'`, env.buyerOrg)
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
		"unreviewed_vendors": 1,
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

// An alert reaches the vendors that are connected when it is sent. Private
// records are never contacted, and vendors connected later do not see it.
func TestThreatListCountsOneReplyPerVendorByStatus(t *testing.T) {
	env := setupTestEnv(t)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := env.pool.Exec(env.ctx, sql, args...); err != nil {
			t.Fatalf("seed: %v\n%s", err, sql)
		}
	}
	connectedVendor := func(name string) (supplier string) {
		conn, supplier := env.createPrivateVendor(env.buyerTok, name)
		exec(`UPDATE connections SET mode = 'network_connected', approved_at = NOW() WHERE id = $1`, conn)
		return supplier
	}
	replies := map[string]string{}
	for name, status := range map[string]string{
		"Threat A": "affected", "Threat B": "investigating", "Threat C": "fixed", "Threat D": "not_affected", "Threat E": "not_affected", "Threat F": "",
	} {
		supplier := connectedVendor(name)
		replies[supplier] = status
		if status == "affected" {
			// A second connection to the same vendor must not count its reply twice.
			exec(`INSERT INTO products (supplier_org_id, name) VALUES ($1, 'Second product')`, supplier)
			exec(`INSERT INTO connections (client_org_id, supplier_org_id, product_id, mode, approved_at)
			      SELECT $1, $2, id, 'network_connected', NOW() FROM products WHERE supplier_org_id = $2`, env.buyerOrg, supplier)
		}
	}
	env.createPrivateVendor(env.buyerTok, "Threat Private")

	code, res := env.doJSON(http.MethodPost, "/api/v1/threats", env.buyerTok, map[string]any{"title": "Library flaw", "severity": "high", "description": "Are you affected?"})
	if code != http.StatusCreated {
		t.Fatalf("publish: %d %v", code, res)
	}
	threat := res["id"].(string)
	for supplier, status := range replies {
		if status != "" {
			exec(`INSERT INTO emerging_threat_responses (threat_id, supplier_org_id, status) VALUES ($1, $2, $3)`, threat, supplier, status)
		}
	}
	connectedVendor("Threat Late")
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

// The home pages and the to-do list are built from this one answer.
func TestActionCentreListsWhatEachSideHasToDo(t *testing.T) {
	env := setupTestEnv(t)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := env.pool.Exec(env.ctx, sql, args...); err != nil {
			t.Fatalf("seed: %v\n%s", err, sql)
		}
	}
	list := func(token, name string) []map[string]any {
		t.Helper()
		code, res := env.doJSON(http.MethodGet, "/api/v1/action-centre", token, nil)
		if code != http.StatusOK {
			t.Fatalf("action centre: %d %v", code, res)
		}
		out := []map[string]any{}
		for _, x := range res[name].([]any) {
			out = append(out, x.(map[string]any))
		}
		return out
	}

	exec(`INSERT INTO connections (client_org_id, supplier_org_id, mode) VALUES ($1, $2, 'network_connected')`, env.buyerOrg, env.supOrg)
	answered, supplierA := env.createPrivateVendor(env.buyerTok, "Answered")
	silent, _ := env.createPrivateVendor(env.buyerTok, "Silent")
	exec(`UPDATE connections SET mode = 'network_connected', approved_at = NOW() WHERE id IN ($1, $2)`, answered, silent)
	env.createPrivateVendor(env.buyerTok, "Never contacted")
	otherOrg, _, otherTok := env.newOrg("Unrelated Client", "client")

	// Fixes: finished ones are left out, and each side sees the other's name.
	exec(`INSERT INTO remediation_requests (connection_id, title, status, due_date)
	      SELECT id, t.title, t.status, '2026-02-03' FROM connections,
	             (VALUES ('open fix', 'open'), ('sent fix', 'submitted'), ('done fix', 'verified')) t(title, status)
	      WHERE client_org_id = $1 AND supplier_org_id = $2`, env.buyerOrg, env.supOrg)
	for token, want := range map[string]string{env.buyerTok: "client", env.supTok: "supplier"} {
		fixes := list(token, "remediations")
		if len(fixes) != 2 {
			t.Fatalf("%s sees %d fixes, want 2: %v", want, len(fixes), fixes)
		}
		for _, f := range fixes {
			if f["perspective"] != want || f["due_date"] != "2026-02-03" || f["status"] == "verified" {
				t.Errorf("fix = %v", f)
			}
		}
	}

	// Threats: the sender sees who has not answered, the receiver does not.
	code, res := env.doJSON(http.MethodPost, "/api/v1/threats", env.buyerTok, map[string]any{"title": "To-do threat", "severity": "high", "description": "Tell us whether you are affected"})
	if code != http.StatusCreated {
		t.Fatalf("publish: %d %v", code, res)
	}
	threat := res["id"].(string)
	exec(`INSERT INTO emerging_threat_responses (threat_id, supplier_org_id, status) VALUES ($1, $2, 'fixed')`, threat, supplierA)
	find := func(token string) map[string]any {
		for _, x := range list(token, "emerging_threats") {
			if x["id"] == threat {
				return x
			}
		}
		return nil
	}
	if got := find(env.buyerTok); got == nil || got["is_publisher"] != true || got["waiting_vendors"] != float64(2) {
		t.Errorf("sender sees %v, want 2 vendors waiting", got)
	}
	if got := find(env.supTok); got == nil || got["is_publisher"] != false || got["waiting_vendors"] != float64(0) || got["my_status"] != "unanswered" {
		t.Errorf("receiver sees %v", got)
	}
	if got := find(otherTok); got != nil {
		t.Errorf("an unrelated client sees the alert: %v", got)
	}

	// Buyer questions: only open ones, only for the vendor who has to answer.
	exec(`INSERT INTO directory_listings (supplier_id, visibility, description, country, category, size_band, regions)
	      VALUES ($1, 'listed', '', '', '', '', '') ON CONFLICT (supplier_id) DO NOTHING`, env.supOrg)
	exec(`INSERT INTO directory_enquiries (buyer_id, supplier_id, message, kind, status) VALUES ($1, $2, 'hello', 'contact', 'pending'), ($3, $2, 'old', 'contact', 'declined')`, env.buyerOrg, env.supOrg, otherOrg)
	if got := list(env.supTok, "pending_enquiries"); len(got) != 1 || got[0]["kind"] != "contact" || got[0]["company"] == "" {
		t.Errorf("vendor questions = %v, want the open one", got)
	}
	if got := list(env.buyerTok, "pending_enquiries"); len(got) != 0 {
		t.Errorf("the buyer who asked sees it as a question to answer: %v", got)
	}

	// Documents that run out soon say which vendor they belong to.
	exec(`INSERT INTO documents (owner_org_id, connection_id, file_name, expires_at) VALUES
	      ($1, $2, 'soon.pdf', CURRENT_DATE + 5), ($1, $2, 'later.pdf', CURRENT_DATE + 90), ($1, NULL, 'own.pdf', CURRENT_DATE - 1)`, env.buyerOrg, answered)
	docs := list(env.buyerTok, "expiring_documents")
	if len(docs) != 2 || docs[0]["file_name"] != "own.pdf" || docs[0]["connection_id"] != "" || docs[1]["connection_id"] != answered {
		t.Errorf("expiring documents = %v", docs)
	}

	// A newer certificate replaces the old one. Another policy does not replace a policy.
	exec(`INSERT INTO documents (owner_org_id, connection_id, file_name, doc_category, expires_at, created_at) VALUES
	      ($1, $2, 'soc-2025.pdf', 'soc2', CURRENT_DATE - 9, NOW() - INTERVAL '1 year'), ($1, $2, 'soc-2026.pdf', 'soc2', CURRENT_DATE + 300, NOW()),
	      ($1, $2, 'access.pdf', 'policy', CURRENT_DATE + 3, NOW() - INTERVAL '1 year'), ($1, $2, 'backup.pdf', 'policy', CURRENT_DATE + 300, NOW()),
	      ($1, $2, 'soon.pdf', 'other', CURRENT_DATE + 400, NOW() + INTERVAL '1 minute')`, env.buyerOrg, answered)
	names := []any{}
	for _, d := range list(env.buyerTok, "expiring_documents") {
		names = append(names, d["file_name"])
	}
	if len(names) != 2 || names[0] != "own.pdf" || names[1] != "access.pdf" {
		t.Errorf("documents still to replace = %v, want own.pdf and access.pdf", names)
	}
}

// Without a review, the average is worked out from the vendors as they are now.
func TestExecutiveReportingAveragesLiveScoresWithoutReviews(t *testing.T) {
	env := setupTestEnv(t)
	var want, scored float64
	for i := range 7 {
		conn, _ := env.createPrivateVendor(env.buyerTok, fmt.Sprintf("Live %d", i))
		if i > 0 { // The first vendor has no result, so it must not pull the average down.
			if _, err := env.pool.Exec(env.ctx, `INSERT INTO control_reviews (connection_id, control_id, override_status)
				SELECT $1, id, CASE WHEN row_number() OVER (ORDER BY code) <= $2 THEN 'compliant' ELSE 'not_compliant' END
				FROM controls ORDER BY code LIMIT 7`, conn, i); err != nil {
				t.Fatal(err)
			}
		}
		rep, err := scoring.EvaluateConnection(env.ctx, env.pool, conn)
		if err != nil {
			t.Fatal(err)
		}
		if rep.CompliantCount > 0 || rep.NonCompliantCount > 0 {
			want += rep.ComplianceScore
			scored++
		}
	}
	if scored < 6 {
		t.Fatalf("only %v vendors have a score, the test needs 6", scored)
	}
	want = float64(int(want/scored*10)) / 10
	code, res := env.doJSON(http.MethodGet, "/api/v1/reporting/executive", env.buyerTok, nil)
	if code != http.StatusOK || want <= 0 || res["avg_compliance_score"] != want || res["unreviewed_vendors"] != float64(7) {
		t.Errorf("reporting = %d %v, want an average of %v and 7 unreviewed", code, res, want)
	}
}
