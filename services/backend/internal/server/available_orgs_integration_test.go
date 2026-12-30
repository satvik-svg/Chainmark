package server

import (
	"net/http"
	"testing"
)

// orgParents maps each organisation in the caller's switcher list to the
// parent_org_id the API reports for it.
func (e *testEnv) orgParents(token string) map[string]string {
	e.t.Helper()
	code, res := e.doJSON(http.MethodGet, "/api/v1/auth/available-orgs", token, nil)
	if code != http.StatusOK {
		e.t.Fatalf("available orgs: %d %v", code, res)
	}
	out := map[string]string{}
	for _, raw := range res["organisations"].([]any) {
		o := raw.(map[string]any)
		parent, _ := o["parent_org_id"].(string)
		out[o["id"].(string)] = parent
	}
	return out
}

func TestAvailableOrgsNestsSubsidiariesUnderTheirParent(t *testing.T) {
	env := setupTestEnv(t)

	code, res := env.doJSON(http.MethodPost, "/api/v1/federated/sub-entities", env.buyerTok, map[string]any{"name": "Buyer Subsidiary " + env.buyerOrg[:8]})
	if code != http.StatusCreated {
		t.Fatalf("add sub-entity: %d %v", code, res)
	}
	childID := res["child_org_id"].(string)
	t.Cleanup(func() { _, _ = env.pool.Exec(env.ctx, `DELETE FROM organisations WHERE id = $1`, childID) })

	// The owner belongs to both, so the subsidiary is nested under the parent.
	parents := env.orgParents(env.buyerTok)
	if got, ok := parents[childID]; !ok || got != env.buyerOrg {
		t.Fatalf("subsidiary parent_org_id = %q (listed %v), want %q", got, ok, env.buyerOrg)
	}
	if got := parents[env.buyerOrg]; got != "" {
		t.Fatalf("parent organisation reported its own parent %q, want none", got)
	}

	// A member of only the subsidiary must not learn which organisation owns it.
	_, memberTok := env.addMember(childID, "analyst")
	parents = env.orgParents(memberTok)
	if got, ok := parents[childID]; !ok || got != "" {
		t.Fatalf("subsidiary-only member saw parent_org_id = %q (listed %v), want it hidden", got, ok)
	}
	if _, ok := parents[env.buyerOrg]; ok {
		t.Fatal("subsidiary-only member was shown the parent organisation")
	}
}
