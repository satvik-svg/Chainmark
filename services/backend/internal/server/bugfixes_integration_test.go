package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"chainmark/backend/internal/ai"
	"chainmark/backend/internal/config"
	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/scoring"
)

type testEnv struct {
	t         *testing.T
	ctx       context.Context
	pool      *pgxpool.Pool
	srv       *Server
	buyerOrg  string
	buyerUser string
	buyerTok  string
	supOrg    string
	supUser   string
	supTok    string
	ctrlD1    string
	ctrlD3    string
	ctrlB1    string
	ctrlA1    string
	ctrlJ2    string
	framework string
}

func setupTestEnv(t *testing.T) *testEnv {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set TEST_DATABASE_URL to run isolated PostgreSQL regression tests")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect test db: %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	cfg := &config.Config{
		AppURL:        "http://localhost:3000",
		EncryptionKey: []byte("0123456789abcdef0123456789abcdef"),
	}
	disp := jobs.NewDispatcher(cfg, pool)
	srv := New(cfg, pool, disp)

	env := &testEnv{t: t, ctx: ctx, pool: pool, srv: srv}

	if err := pool.QueryRow(ctx, `SELECT id FROM framework_versions WHERE is_active = TRUE LIMIT 1`).Scan(&env.framework); err != nil {
		t.Fatalf("load active framework: %v", err)
	}
	mustCtrl := func(code string) string {
		var id string
		if err := pool.QueryRow(ctx, `SELECT id FROM controls WHERE code = $1`, code).Scan(&id); err != nil {
			t.Fatalf("load control %s: %v", code, err)
		}
		return id
	}
	env.ctrlD1 = mustCtrl("D.1")
	env.ctrlD3 = mustCtrl("D.3")
	env.ctrlB1 = mustCtrl("B.1")
	env.ctrlA1 = mustCtrl("A.1")
	env.ctrlJ2 = mustCtrl("J.2")

	suffix := uuid.NewString()[:8]
	env.buyerOrg, env.buyerUser, env.buyerTok = env.createOrgUser("Buyer "+suffix, "buyer-"+suffix+"@example.test", "client")
	env.supOrg, env.supUser, env.supTok = env.createOrgUser("Supplier "+suffix, "sup-"+suffix+"@example.test", "supplier")

	_, err = pool.Exec(ctx, `
		INSERT INTO directory_listings (supplier_id, visibility, description, country, category, size_band, regions)
		VALUES ($1, 'listed', 'Payroll platform', 'UK', 'Payroll', '51-200', 'UK, EU')
	`, env.supOrg)
	if err != nil {
		t.Fatalf("seed directory listing: %v", err)
	}

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM organisations WHERE id IN ($1, $2)`, env.buyerOrg, env.supOrg)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id IN ($1, $2)`, env.buyerUser, env.supUser)
	})

	return env
}

func (e *testEnv) createOrgUser(name, email, orgType string) (string, string, string) {
	e.t.Helper()
	var orgID, userID string
	slug := normalizeOrgName(name) + "-" + uuid.NewString()[:6]
	if err := e.pool.QueryRow(e.ctx, `
		INSERT INTO organisations (name, slug, normalized_name, primary_domain, industry, org_type, is_verified_client)
		VALUES ($1, $2, $3, $4, 'Technology', $5, TRUE) RETURNING id
	`, name, slug, normalizeOrgName(name), slug+".example.test", orgType).Scan(&orgID); err != nil {
		e.t.Fatalf("create org %s: %v", name, err)
	}
	hash, err := crypto.HashPassword("TestPass123!")
	if err != nil {
		e.t.Fatalf("hash password: %v", err)
	}
	if err := e.pool.QueryRow(e.ctx, `
		INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id
	`, email, hash, name+" Admin").Scan(&userID); err != nil {
		e.t.Fatalf("create user %s: %v", email, err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO org_memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')`, orgID, userID); err != nil {
		e.t.Fatalf("create membership: %v", err)
	}
	tok, err := crypto.RandomToken(32)
	if err != nil {
		e.t.Fatalf("random token: %v", err)
	}
	if _, err := e.pool.Exec(e.ctx, `
		INSERT INTO sessions (user_id, active_org_id, token_hash, expires_at)
		VALUES ($1, $2, $3, $4)
	`, userID, orgID, crypto.SHA256Hex(tok), time.Now().UTC().Add(24*time.Hour)); err != nil {
		e.t.Fatalf("create session: %v", err)
	}
	return orgID, userID, tok
}

func (e *testEnv) doJSON(method, path, token string, body any) (int, map[string]any) {
	e.t.Helper()
	var rdr *bytes.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			e.t.Fatalf("marshal body: %v", err)
		}
		rdr = bytes.NewReader(b)
	} else {
		rdr = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, rdr)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	e.srv.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// Covers Findings 2 & 3: product-specific invitations preserve product_id and product_name,
// and explicit standard_policy is separated from automatic default custom policy selection.
func TestProductInviteAndStandardVsCustomPolicy(t *testing.T) {
	env := setupTestEnv(t)

	// Supplier creates a product "Bad Payroll"
	code, prodRes := env.doJSON(http.MethodPost, "/api/v1/products", env.supTok, map[string]any{
		"name": "Bad Payroll", "category": "Payroll", "description": "Legacy payroll", "hosting_regions": []string{"UK"},
	})
	if code != http.StatusCreated {
		t.Fatalf("create product: status=%d body=%v", code, prodRes)
	}
	prodID := prodRes["id"].(string)

	// Supplier answers D.3 (patch SLA, product_overridable=true):
	// Company profile = 10 days; Bad Payroll override = 10 days (D.3 framework default max_value=14).
	_, compSet := env.doJSON(http.MethodGet, "/api/v1/assessments/official", env.supTok, nil)
	compAsID := compSet["answer_set_id"].(string)
	code, _ = env.doJSON(http.MethodPut, "/api/v1/assessments/answer-sets/"+compAsID+"/answers", env.supTok, map[string]any{
		"answers": []map[string]any{
			{"control_id": env.ctrlD3, "value": map[string]any{"number": 10}},
			{"control_id": env.ctrlD1, "value": map[string]any{"bool": true}},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("save company answers: status=%d", code)
	}

	_, prodSet := env.doJSON(http.MethodGet, "/api/v1/assessments/official?product_id="+prodID, env.supTok, nil)
	prodAsID := prodSet["answer_set_id"].(string)
	code, _ = env.doJSON(http.MethodPut, "/api/v1/assessments/answer-sets/"+prodAsID+"/answers", env.supTok, map[string]any{
		"answers": []map[string]any{
			{"control_id": env.ctrlD1, "value": map[string]any{"bool": false}},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("save product answers: status=%d", code)
	}

	// Buyer creates a stricter default custom policy: D.3 max_value = 7 days (stricter than framework default 14)
	code, polRes := env.doJSON(http.MethodPost, "/api/v1/policies", env.buyerTok, map[string]any{
		"name": "Strict Banking Default", "is_default": true,
		"rules": []map[string]any{
			{"control_id": env.ctrlD3, "is_required": true, "threshold": map[string]any{"max_value": 7}, "severity": "high"},
			{"control_id": env.ctrlD1, "is_required": true, "threshold": map[string]any{}, "severity": "critical"},
		},
	})
	if code != http.StatusCreated {
		t.Fatalf("create strict default policy: status=%d body=%v", code, polRes)
	}
	strictPolID := polRes["id"].(string)

	// Reject contradictory request combining standard_policy=true with a policy_id
	code, _ = env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{
		"existing_supplier_id": env.supOrg, "product_id": prodID, "policy_id": strictPolID, "standard_policy": true,
	})
	if code != http.StatusBadRequest {
		t.Fatalf("expected 400 when combining standard_policy and policy_id, got %d", code)
	}

	// 1) Connect to Bad Payroll with explicit standard_policy=true -> must keep policy_id NULL (framework default 14d)
	code, invProd := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{
		"existing_supplier_id": env.supOrg, "product_id": prodID, "policy_id": "", "standard_policy": true,
	})
	if code != http.StatusCreated {
		t.Fatalf("product invite failed: status=%d body=%v", code, invProd)
	}
	prodConnID := invProd["connection_id"].(string)

	// Supplier approves product connection
	code, _ = env.doJSON(http.MethodPost, "/api/v1/connections/"+prodConnID+"/respond", env.supTok, map[string]any{"decision": "approve"})
	if code != http.StatusOK {
		t.Fatalf("approve product connection: status=%d", code)
	}

	// GET /connections/{id} must return product_id, product_name="Bad Payroll", and policy_id=nil
	code, connDetail := env.doJSON(http.MethodGet, "/api/v1/connections/"+prodConnID, env.buyerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("get connection: status=%d", code)
	}
	if connDetail["product_id"] != prodID || connDetail["product_name"] != "Bad Payroll" {
		t.Fatalf("product selection lost: got product_id=%v product_name=%v", connDetail["product_id"], connDetail["product_name"])
	}
	if connDetail["policy_id"] != nil {
		t.Fatalf("explicit standard_policy silently became custom policy %v", connDetail["policy_id"])
	}

	// Evaluate compliance: D.3=10d passes framework 14d, while D.1=false (Bad Payroll override) fails!
	rep, err := scoring.EvaluateConnection(env.ctx, env.pool, prodConnID)
	if err != nil {
		t.Fatalf("evaluate product connection: %v", err)
	}
	if rep.ProductName != "Bad Payroll" || rep.PolicyID != nil {
		t.Fatalf("report metadata mismatch: product=%q policy=%v", rep.ProductName, rep.PolicyID)
	}
	statusByCode := map[string]string{}
	for _, c := range rep.Controls {
		statusByCode[c.Code] = c.Status
	}
	if statusByCode["D.3"] != "Compliant" {
		t.Fatalf("expected D.3 (10d) to pass standard policy (14d), got %s", statusByCode["D.3"])
	}
	if statusByCode["D.1"] != "NotCompliant" {
		t.Fatalf("expected D.1 product override (false) to fail, got %s", statusByCode["D.1"])
	}

	// 2) Connect company-wide with automatic policy selection (policy_id="" & standard_policy=false)
	//    -> must pick buyer's default strict policy (D.3 max 7d -> 10d fails!)
	code, invComp := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{
		"existing_supplier_id": env.supOrg, "policy_id": "", "standard_policy": false,
	})
	if code != http.StatusCreated {
		t.Fatalf("company invite failed: status=%d body=%v", code, invComp)
	}
	compConnID := invComp["connection_id"].(string)
	code, _ = env.doJSON(http.MethodPost, "/api/v1/connections/"+compConnID+"/respond", env.supTok, map[string]any{"decision": "approve"})
	if code != http.StatusOK {
		t.Fatalf("approve company connection: status=%d", code)
	}
	repComp, err := scoring.EvaluateConnection(env.ctx, env.pool, compConnID)
	if err != nil {
		t.Fatalf("evaluate company connection: %v", err)
	}
	if repComp.PolicyID == nil || *repComp.PolicyID != strictPolID {
		t.Fatalf("expected automatic selection to assign strict policy %s, got %v", strictPolID, repComp.PolicyID)
	}
	compStatus := map[string]string{}
	for _, c := range repComp.Controls {
		compStatus[c.Code] = c.Status
	}
	if compStatus["D.3"] != "NotCompliant" {
		t.Fatalf("expected D.3 (10d) to fail strict policy (7d), got %s", compStatus["D.3"])
	}
	if compStatus["D.1"] != "Compliant" {
		t.Fatalf("expected company-level D.1 (true) to pass, got %s", compStatus["D.1"])
	}
}

// Covers Findings 4 & 12: negative/ambiguous keyword matches become unverified evidence suggestions
// (never verified answers), and remapping from an undated document clears old dates.
func TestAIMappingUnverifiedSuggestionsAndClearsOldDates(t *testing.T) {
	env := setupTestEnv(t)

	// Create private vendor connection
	code, pv := env.doJSON(http.MethodPost, "/api/v1/vendors/private", env.buyerTok, map[string]any{
		"name": "Mapped Vendor", "criticality": "high",
	})
	if code != http.StatusCreated {
		t.Fatalf("create private vendor: status=%d body=%v", code, pv)
	}
	connID := pv["connection_id"].(string)
	privSupID := pv["supplier_org_id"].(string)

	// Create private answer set and pre-seed an older dated AI answer on B.1 (ISO 27001)
	var asID string
	if err := env.pool.QueryRow(env.ctx, `
		INSERT INTO answer_sets (supplier_org_id, connection_id, source_layer, framework_version_id)
		VALUES ($1, $2, 'client_ai_private', $3) RETURNING id
	`, privSupID, connID, env.framework).Scan(&asID); err != nil {
		t.Fatalf("seed private answer_set: %v", err)
	}
	if _, err := env.pool.Exec(env.ctx, `
		INSERT INTO control_answers (answer_set_id, control_id, value_json, expiry_date, performed_date, ai_generated, evidence_verification_status)
		VALUES ($1, $2, '{"bool":true}'::jsonb, '2027-11-30', '2026-01-15', TRUE, 'verified')
	`, asID, env.ctrlB1); err != nil {
		t.Fatalf("seed legacy dated ai answer: %v", err)
	}

	// Insert clean document + chunk directly (compatible with DBs with or without pgvector)
	var docID string
	if err := env.pool.QueryRow(env.ctx, `
		INSERT INTO documents (owner_org_id, connection_id, file_name, mime_type, size_bytes, inline_text_content, malware_scan_status, doc_category)
		VALUES ($1, $2, 'replacement-undated.txt', 'text/plain', 220, 'test', 'clean', 'policy') RETURNING id
	`, env.buyerOrg, connID).Scan(&docID); err != nil {
		t.Fatalf("insert document: %v", err)
	}
	chunkText := "Mapped Vendor does not require MFA for staff. Patch SLA is 19 days. Hosting data residency is discussed without listing a country. ISO 27001 certificate summary without any date."
	if _, err := env.pool.Exec(env.ctx, `
		INSERT INTO document_chunks (document_id, page_number, chunk_index, content)
		VALUES ($1, 1, 0, $2)
	`, docID, chunkText); err != nil {
		t.Fatalf("insert chunk: %v", err)
	}

	var runID string
	if err := env.pool.QueryRow(env.ctx, `
		INSERT INTO ai_mapping_runs (connection_id, answer_set_id, status) VALUES ($1, $2, 'sources_indexing') RETURNING id
	`, connID, asID).Scan(&runID); err != nil {
		t.Fatalf("insert ai_mapping_run: %v", err)
	}

	mapped, err := ai.RunAIMapping(env.ctx, env.srv.cfg, env.pool, runID, connID, asID, privSupID, "Mapped Vendor")
	if err != nil {
		t.Fatalf("RunAIMapping failed: %v", err)
	}
	if mapped < 3 {
		t.Fatalf("expected at least 3 suggested controls (D.1, D.3, B.1), got %d", mapped)
	}

	// Verify every mapped control has empty value_json, NULL dates, unverified status, and citations
	for _, tc := range []struct{ code, cid string }{
		{"D.1", env.ctrlD1},
		{"D.3", env.ctrlD3},
		{"B.1", env.ctrlB1},
		{"J.2", env.ctrlJ2},
	} {
		var valRaw, citRaw []byte
		var exp, perf *time.Time
		var verStatus string
		var aiGen bool
		err := env.pool.QueryRow(env.ctx, `
			SELECT value_json, expiry_date, performed_date, evidence_verification_status, ai_generated, ai_citations_json
			FROM control_answers WHERE answer_set_id = $1 AND control_id = $2
		`, asID, tc.cid).Scan(&valRaw, &exp, &perf, &verStatus, &aiGen, &citRaw)
		if err != nil {
			t.Fatalf("query mapped control %s: %v", tc.code, err)
		}
		var val map[string]any
		_ = json.Unmarshal(valRaw, &val)
		if len(val) != 0 {
			t.Fatalf("control %s should not auto-populate unsupported value_json, got %v", tc.code, val)
		}
		if exp != nil || perf != nil {
			t.Fatalf("control %s retained stale dates: exp=%v perf=%v", tc.code, exp, perf)
		}
		if verStatus != "unverified" || !aiGen {
			t.Fatalf("control %s should be unverified ai suggestion, got status=%s aiGen=%v", tc.code, verStatus, aiGen)
		}
		var cits []any
		_ = json.Unmarshal(citRaw, &cits)
		if len(cits) == 0 {
			t.Fatalf("control %s missing citations", tc.code)
		}
	}

	// Evaluate connection: none of the AI suggestions should score as Compliant
	rep, err := scoring.EvaluateConnection(env.ctx, env.pool, connID)
	if err != nil {
		t.Fatalf("EvaluateConnection failed: %v", err)
	}
	if rep.CompliantCount != 0 {
		t.Fatalf("expected 0 compliant controls from unverified AI suggestions, got %d", rep.CompliantCount)
	}
}

// Covers Finding 5: failed rule rolls back entire policy creation and update atomically.
func TestAtomicPolicyCreateAndUpdate(t *testing.T) {
	env := setupTestEnv(t)
	badControlID := uuid.NewString() // nonexistent FK

	// 1) Create policy with valid 1st rule and failing 2nd rule -> must leave 0 rows
	code, _ := env.doJSON(http.MethodPost, "/api/v1/policies", env.buyerTok, map[string]any{
		"name": "Should Rollback Policy", "description": "Atomic test",
		"rules": []map[string]any{
			{"control_id": env.ctrlD1, "is_required": true, "threshold": map[string]any{}, "severity": "high"},
			{"control_id": badControlID, "is_required": true, "threshold": map[string]any{}, "severity": "high"},
		},
	})
	if code == http.StatusCreated || code == http.StatusOK {
		t.Fatalf("expected failed policy creation on invalid 2nd rule, got status %d", code)
	}
	var count int
	if err := env.pool.QueryRow(env.ctx, `SELECT count(*) FROM policies WHERE client_org_id = $1 AND name = 'Should Rollback Policy'`, env.buyerOrg).Scan(&count); err != nil {
		t.Fatalf("query policies: %v", err)
	}
	if count != 0 {
		t.Fatalf("partial policy committed despite failed rule: count=%d", count)
	}

	// 2) Create a valid policy, then attempt an update whose 2nd rule fails -> original must remain intact
	code, created := env.doJSON(http.MethodPost, "/api/v1/policies", env.buyerTok, map[string]any{
		"name": "Original Policy", "description": "Original desc",
		"rules": []map[string]any{
			{"control_id": env.ctrlD1, "is_required": true, "threshold": map[string]any{}, "severity": "medium"},
		},
	})
	if code != http.StatusCreated {
		t.Fatalf("create valid policy: status=%d body=%v", code, created)
	}
	polID := created["id"].(string)

	code, _ = env.doJSON(http.MethodPut, "/api/v1/policies/"+polID, env.buyerTok, map[string]any{
		"name": "Mutated Name", "description": "Mutated desc",
		"rules": []map[string]any{
			{"control_id": env.ctrlD1, "is_required": false, "threshold": map[string]any{}, "severity": "low"},
			{"control_id": badControlID, "is_required": true, "threshold": map[string]any{}, "severity": "critical"},
		},
	})
	if code == http.StatusOK {
		t.Fatalf("expected failed policy update on invalid 2nd rule, got 200")
	}
	var savedName string
	var savedReq bool
	if err := env.pool.QueryRow(env.ctx, `
		SELECT p.name, pr.is_required FROM policies p JOIN policy_rules pr ON pr.policy_id = p.id
		WHERE p.id = $1 AND pr.control_id = $2
	`, polID, env.ctrlD1).Scan(&savedName, &savedReq); err != nil {
		t.Fatalf("verify preserved policy: %v", err)
	}
	if savedName != "Original Policy" || !savedReq {
		t.Fatalf("failed update mutated policy: name=%q is_required=%v", savedName, savedReq)
	}
}

// Covers Finding 7: an official-layer read failure after private answers load returns an error, never a partial score.
func TestScoringPropagatesOfficialLayerReadFailure(t *testing.T) {
	env := setupTestEnv(t)

	// Connect buyer & supplier
	code, inv := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{
		"existing_supplier_id": env.supOrg, "standard_policy": true,
	})
	if code != http.StatusCreated {
		t.Fatalf("invite: status=%d body=%v", code, inv)
	}
	connID := inv["connection_id"].(string)
	code, _ = env.doJSON(http.MethodPost, "/api/v1/connections/"+connID+"/respond", env.supTok, map[string]any{"decision": "approve"})
	if code != http.StatusOK {
		t.Fatalf("approve: status=%d", code)
	}

	// Seed a valid private answer (layer 1 loads cleanly)
	var privAsID string
	if err := env.pool.QueryRow(env.ctx, `
		INSERT INTO answer_sets (supplier_org_id, connection_id, source_layer, framework_version_id)
		VALUES ($1, $2, 'client_ai_private', $3) RETURNING id
	`, env.supOrg, connID, env.framework).Scan(&privAsID); err != nil {
		t.Fatalf("seed private answer set: %v", err)
	}
	if _, err := env.pool.Exec(env.ctx, `
		INSERT INTO control_answers (answer_set_id, control_id, value_json)
		VALUES ($1, $2, '{"bool":true}'::jsonb)
	`, privAsID, env.ctrlD1); err != nil {
		t.Fatalf("seed private answer: %v", err)
	}

	// Seed a corrupted official row (ai_citations_json is object {} instead of array [] -> pgx scan fails on official layer)
	var offAsID string
	if err := env.pool.QueryRow(env.ctx, `
		INSERT INTO answer_sets (supplier_org_id, source_layer, framework_version_id)
		VALUES ($1, 'vendor_official', $2) RETURNING id
	`, env.supOrg, env.framework).Scan(&offAsID); err != nil {
		t.Fatalf("seed official answer set: %v", err)
	}
	if _, err := env.pool.Exec(env.ctx, `
		INSERT INTO control_answers (answer_set_id, control_id, value_json, ai_citations_json)
		VALUES ($1, $2, '{"bool":false}'::jsonb, '{}'::jsonb)
	`, offAsID, env.ctrlD1); err != nil {
		t.Fatalf("seed corrupt official answer: %v", err)
	}

	rep, err := scoring.EvaluateConnection(env.ctx, env.pool, connID)
	if err == nil || rep != nil {
		t.Fatalf("expected error and nil report when official layer read fails, got rep=%+v err=%v", rep, err)
	}
}

// Covers Finding 9: verifying 1 of 2 required controls and saving an unrelated edit keeps verified coverage at 50%.
func TestPreservesOfficialVerificationAcrossUnrelatedEdits(t *testing.T) {
	env := setupTestEnv(t)

	// Buyer creates a 2-required-control policy (D.1 and A.1 required; all others optional)
	rows, err := env.pool.Query(env.ctx, `SELECT id FROM controls`)
	if err != nil {
		t.Fatalf("list controls: %v", err)
	}
	rules := []map[string]any{}
	for rows.Next() {
		var cid string
		_ = rows.Scan(&cid)
		rules = append(rules, map[string]any{
			"control_id": cid, "is_required": cid == env.ctrlD1 || cid == env.ctrlA1, "threshold": map[string]any{}, "severity": "medium",
		})
	}
	rows.Close()
	code, polRes := env.doJSON(http.MethodPost, "/api/v1/policies", env.buyerTok, map[string]any{
		"name": "Two Control Policy", "rules": rules,
	})
	if code != http.StatusCreated {
		t.Fatalf("create 2-control policy: status=%d body=%v", code, polRes)
	}
	polID := polRes["id"].(string)

	// Supplier submits both D.1 and A.1
	_, setRes := env.doJSON(http.MethodGet, "/api/v1/assessments/official", env.supTok, nil)
	asID := setRes["answer_set_id"].(string)
	code, _ = env.doJSON(http.MethodPut, "/api/v1/assessments/answer-sets/"+asID+"/answers", env.supTok, map[string]any{
		"answers": []map[string]any{
			{"control_id": env.ctrlD1, "value": map[string]any{"bool": true}, "notes": "SSO + MFA"},
			{"control_id": env.ctrlA1, "value": map[string]any{"bool": false}, "notes": "Draft"},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("save initial answers: status=%d", code)
	}

	// Mark D.1 as verified
	if _, err := env.pool.Exec(env.ctx, `
		UPDATE control_answers SET evidence_verification_status = 'verified'
		WHERE answer_set_id = $1 AND control_id = $2
	`, asID, env.ctrlD1); err != nil {
		t.Fatalf("mark D.1 verified: %v", err)
	}

	// Resubmit ALL loaded answers while changing only A.1 (simulating ProfilePoliciesModule Save)
	today := time.Now().UTC().Format("2006-01-02")
	code, _ = env.doJSON(http.MethodPut, "/api/v1/assessments/answer-sets/"+asID+"/answers", env.supTok, map[string]any{
		"answers": []map[string]any{
			{"control_id": env.ctrlD1, "value": map[string]any{"bool": true}, "notes": "SSO + MFA"},
			{"control_id": env.ctrlA1, "value": map[string]any{"bool": true}, "performed_date": today, "notes": "Published policy"},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("resubmit answers: status=%d", code)
	}

	matches, err := scoring.DirectoryMatches(env.ctx, env.pool, []string{env.supOrg}, polID, env.buyerOrg)
	if err != nil {
		t.Fatalf("DirectoryMatches failed: %v", err)
	}
	m := matches[env.supOrg]
	if m == nil {
		t.Fatalf("missing match for supplier")
	}
	if m.Score != 100 || m.Coverage != 50 {
		t.Fatalf("expected Score=100 Coverage=50 after unrelated edit, got Score=%d Coverage=%d", m.Score, m.Coverage)
	}
}

// A saved date can be removed again, and saving without mentioning it keeps it.
func TestAnswerDatesCanBeRemoved(t *testing.T) {
	env := setupTestEnv(t)
	_, set := env.doJSON(http.MethodGet, "/api/v1/assessments/official", env.supTok, nil)
	path := "/api/v1/assessments/answer-sets/" + set["answer_set_id"].(string) + "/answers"
	dates := func() (expiry, performed string) {
		if err := env.pool.QueryRow(env.ctx, `SELECT COALESCE(expiry_date::text, ''), COALESCE(performed_date::text, '') FROM control_answers WHERE answer_set_id = $1 AND control_id = $2`, set["answer_set_id"], env.ctrlB1).Scan(&expiry, &performed); err != nil {
			t.Fatal(err)
		}
		return
	}
	for _, step := range []struct {
		name              string
		fields            map[string]any
		expiry, performed string
	}{
		{"both set", map[string]any{"expiry_date": "2027-05-01", "performed_date": "2026-05-01"}, "2027-05-01", "2026-05-01"},
		{"not mentioned", map[string]any{}, "2027-05-01", "2026-05-01"},
		{"null", map[string]any{"expiry_date": nil, "performed_date": nil}, "2027-05-01", "2026-05-01"},
		{"expiry emptied", map[string]any{"expiry_date": ""}, "", "2026-05-01"},
		{"performed emptied", map[string]any{"performed_date": ""}, "", ""},
		{"set again", map[string]any{"expiry_date": "2028-01-31"}, "2028-01-31", ""},
	} {
		answer := map[string]any{"control_id": env.ctrlB1, "value": map[string]any{"bool": true}}
		for k, v := range step.fields {
			answer[k] = v
		}
		if code, res := env.doJSON(http.MethodPut, path, env.supTok, map[string]any{"answers": []any{answer}}); code != http.StatusOK {
			t.Fatalf("%s: %d %v", step.name, code, res)
		}
		if expiry, performed := dates(); expiry != step.expiry || performed != step.performed {
			t.Errorf("%s: dates = %q, %q, want %q, %q", step.name, expiry, performed, step.expiry, step.performed)
		}
	}
}

// Covers Finding 10: a failing control in a 3-answer batch rolls back all 3 atomically (no partial HTTP 200).
func TestAtomicAnswerBatchSave(t *testing.T) {
	env := setupTestEnv(t)

	_, setRes := env.doJSON(http.MethodGet, "/api/v1/assessments/official", env.supTok, nil)
	asID := setRes["answer_set_id"].(string)

	code, _ := env.doJSON(http.MethodPut, "/api/v1/assessments/answer-sets/"+asID+"/answers", env.supTok, map[string]any{
		"answers": []map[string]any{
			{"control_id": env.ctrlD1, "value": map[string]any{"bool": true}},
			{"control_id": uuid.NewString(), "value": map[string]any{"bool": true}}, // invalid control FK
			{"control_id": env.ctrlA1, "value": map[string]any{"bool": true}},
		},
	})
	if code == http.StatusOK {
		t.Fatalf("expected failure when 2nd of 3 answers fails, got HTTP 200")
	}
	var count int
	if err := env.pool.QueryRow(env.ctx, `SELECT count(*) FROM control_answers WHERE answer_set_id = $1`, asID).Scan(&count); err != nil {
		t.Fatalf("count control_answers: %v", err)
	}
	if count != 0 {
		t.Fatalf("partial answer save leaked %d rows", count)
	}
}

func TestRegistrationVendorProfile(t *testing.T) {
	e := setupTestEnv(t)
	for _, kind := range []string{"supplier", "both", "client"} {
		t.Run(kind, func(t *testing.T) {
			id := uuid.NewString()
			body := map[string]any{"org_type": kind, "org_name": "Demo " + id, "email": id + "@example.test", "full_name": "Demo Member", "password": "synthetic-test-only"}
			if kind != "client" {
				if code, _ := e.doJSON("POST", "/api/v1/auth/register", "", body); code != 400 {
					t.Fatalf("incomplete profile returned %d", code)
				}
				body["vendor_profile"] = map[string]string{"description": "Demo service", "category": "Hosting", "country": "Ireland", "regions": "EU", "size_band": "10–50"}
			}
			code, res := e.doJSON("POST", "/api/v1/auth/register", "", body)
			if code != 201 {
				t.Fatalf("registration returned %d: %v", code, res)
			}
			org := res["organisation"].(map[string]any)["id"]
			user := res["user"].(map[string]any)["id"]
			defer e.pool.Exec(e.ctx, "DELETE FROM users WHERE id=$1", user)
			defer e.pool.Exec(e.ctx, "DELETE FROM organisations WHERE id=$1", org)
			var count int
			err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM directory_listings WHERE supplier_id=$1 AND
 ($2::text='client' OR (visibility='private' AND description='Demo service' AND category='Hosting' AND country='Ireland' AND regions='EU' AND size_band='10–50'))`, org, kind).Scan(&count)
			if err != nil || (count == 1) != (kind != "client") {
				t.Fatalf("unexpected listing count %d, err %v", count, err)
			}
		})
	}
}
