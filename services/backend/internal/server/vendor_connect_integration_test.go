package server

import (
	"net/http"
	"testing"

	"github.com/google/uuid"
)

// A client can use several products of one vendor. Each is its own connection,
// but the same product, or the company as a whole, is never connected twice.
func TestConnectingToMoreProductsOfTheSameVendor(t *testing.T) {
	env := setupTestEnv(t)
	product := func(name string) (id string) {
		if err := env.pool.QueryRow(env.ctx, `INSERT INTO products (supplier_org_id, name, category) VALUES ($1, $2, 'Payroll') RETURNING id`,
			env.supOrg, name).Scan(&id); err != nil {
			t.Fatalf("create product: %v", err)
		}
		return
	}
	payroll, expenses := product("payroll"), product("expenses")
	connect := func(name, productID string, want int) {
		t.Helper()
		code, res := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{
			"existing_supplier_id": env.supOrg, "product_id": productID, "standard_policy": true,
		})
		if code != want {
			t.Errorf("%s: got %d %v, want %d", name, code, res, want)
		}
	}
	connect("first product", payroll, http.StatusCreated)
	connect("second product", expenses, http.StatusCreated)
	connect("whole company", "", http.StatusCreated)
	connect("first product again", payroll, http.StatusConflict)
	connect("whole company again", "", http.StatusConflict)

	var n int
	if err := env.pool.QueryRow(env.ctx, `SELECT count(*) FROM connections WHERE client_org_id = $1 AND supplier_org_id = $2`, env.buyerOrg, env.supOrg).Scan(&n); err != nil || n != 3 {
		t.Errorf("connections = %d (%v), want 3", n, err)
	}
}

func TestTypingInAVendorYouAlreadyHaveIsRefused(t *testing.T) {
	env := setupTestEnv(t)
	tag := uuid.NewString()[:8]
	email, domain := "security@"+tag+".example.test", tag+".example.test"
	t.Cleanup(func() {
		_, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE primary_domain IN ($1, $2)`, domain, "other-"+domain)
	})
	invite := func(name, email, domain string, want int) {
		t.Helper()
		code, res := env.doJSON(http.MethodPost, "/api/v1/vendors/invite", env.buyerTok, map[string]any{
			"name": "Typed " + tag, "invite_email": email, "domain": domain,
		})
		if code != want {
			t.Errorf("%s: got %d %v, want %d", name, code, res, want)
		}
	}
	invite("first time", email, domain, http.StatusCreated)
	invite("same email", email, "other-"+domain, http.StatusConflict)
	invite("same domain", "someone-else@"+domain, domain, http.StatusConflict)
}
