package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

type sharingEnv struct {
	*testEnv
	asker, owner, silent          string
	askerTok, ownerTok, silentTok string
	community, ownerConn          string
}

// Three members of one community use the same vendor. Only owner finished a
// review; silent has one in progress.
func setupSharing(t *testing.T) *sharingEnv {
	e := &sharingEnv{testEnv: setupTestEnv(t)}
	e.asker, e.askerTok = e.buyerOrg, e.buyerTok
	e.owner, _, e.ownerTok = e.newOrg("Owner", "client")
	e.silent, _, e.silentTok = e.newOrg("Silent", "client")
	if err := e.pool.QueryRow(e.ctx, `INSERT INTO communities (name, sector) VALUES ('Sharing ' || gen_random_uuid(), 'Test') RETURNING id`).Scan(&e.community); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = e.pool.Exec(e.ctx, `DELETE FROM communities WHERE id = $1`, e.community) })
	for _, org := range []string{e.asker, e.owner, e.silent} {
		e.exec(`INSERT INTO community_members (community_id, org_id) VALUES ($1, $2)`, e.community, org)
		e.exec(`INSERT INTO connections (client_org_id, supplier_org_id, mode) VALUES ($1, $2, 'network_connected')`, org, e.supOrg)
	}
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM connections WHERE client_org_id = $1`, e.owner).Scan(&e.ownerConn); err != nil {
		t.Fatal(err)
	}
	e.exec(`INSERT INTO connection_reviews (connection_id, status, compliance_score, non_compliant_count, summary_notes, created_at)
	        VALUES ($1, 'reviewed_rejected', 40, 9, 'Old notes', now() - interval '1 year'), ($1, 'reviewed_approved', 82.5, 3, 'Review stage: Approved', now() - interval '1 day')`, e.ownerConn)
	e.exec(`INSERT INTO connection_reviews (connection_id, status, compliance_score) SELECT id, 'in_review', 10 FROM connections WHERE client_org_id = $1`, e.silent)
	e.exec(`INSERT INTO risks (client_org_id, connection_id, name, description, likelihood, impact, status) VALUES
	        ($1, $2, 'One data centre', 'internal detail', 4, 5, 'open'), ($1, $2, 'Slow patching', 'internal detail', 2, 3, 'open'), ($1, $2, 'Fixed long ago', '', 5, 5, 'closed')`, e.owner, e.ownerConn)
	return e
}

func (e *sharingEnv) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, sql, args...); err != nil {
		e.t.Fatalf("%v\n%s", err, sql)
	}
}

func (e *sharingEnv) call(method, path, token string, body any, want int) map[string]any {
	e.t.Helper()
	code, res := e.doJSON(method, "/api/v1/review-sharing/grants"+path, token, body)
	if code != want {
		e.t.Fatalf("%s %s: got %d %v, want %d", method, path, code, res, want)
	}
	return res
}

func (e *sharingEnv) ask() {
	e.t.Helper()
	e.call(http.MethodPost, "", e.askerTok, map[string]any{"supplier_org_id": e.supOrg}, http.StatusCreated)
}

func (e *sharingEnv) grants(token string) []any {
	e.t.Helper()
	return e.call(http.MethodGet, "", token, nil, http.StatusOK)["grants"].([]any)
}

func (e *sharingEnv) inbox(token string) []string {
	e.t.Helper()
	_, res := e.doJSON(http.MethodGet, "/api/v1/notifications", token, nil)
	out := []string{}
	for _, raw := range res["items"].([]any) {
		if n := raw.(map[string]any); n["destination"] == "reviews" {
			out = append(out, n["title"].(string))
		}
	}
	return out
}

func (e *sharingEnv) nameOf(org string) (name string) {
	e.t.Helper()
	if err := e.pool.QueryRow(e.ctx, `SELECT name FROM organisations WHERE id = $1`, org).Scan(&name); err != nil {
		e.t.Fatal(err)
	}
	return name
}

func TestAskingForReviewsRevealsNobody(t *testing.T) {
	e := setupSharing(t)
	e.ask()

	// The asker sees what it asked and nothing about who has a review.
	res := e.call(http.MethodGet, "", e.askerTok, nil, http.StatusOK)
	raw, _ := json.Marshal(res)
	for _, org := range []string{e.owner, e.silent} {
		if strings.Contains(string(raw), org) || strings.Contains(string(raw), e.nameOf(org)) {
			t.Errorf("the asker learned about %s before it agreed: %s", e.nameOf(org), raw)
		}
	}
	if len(res["asked"].([]any)) != 1 || len(res["grants"].([]any)) != 0 || len(res["vendors"].([]any)) != 1 {
		t.Errorf("asker list = %s", raw)
	}

	// Only the member with a finished review is asked, in its list, inbox and to-do list.
	if got := e.grants(e.ownerTok); len(got) != 1 || got[0].(map[string]any)["recipient_org_name"] != e.nameOf(e.asker) {
		t.Errorf("owner list = %v", got)
	}
	if got := e.inbox(e.ownerTok); len(got) != 1 || !strings.Contains(got[0], "asks for your review of") {
		t.Errorf("owner inbox = %v", got)
	}
	if got := len(e.grants(e.silentTok)) + len(e.inbox(e.silentTok)); got != 0 {
		t.Errorf("a member without a finished review was told")
	}
	todo := func(token string) int {
		_, res := e.doJSON(http.MethodGet, "/api/v1/action-centre", token, nil)
		return len(res["review_requests"].([]any))
	}
	if o, s, a := todo(e.ownerTok), todo(e.silentTok), todo(e.askerTok); o != 1 || s != 0 || a != 0 {
		t.Errorf("to-do counts owner %d silent %d asker %d, want 1 0 0", o, s, a)
	}

	// Once it finishes a review it can answer too, without being asked again.
	e.exec(`INSERT INTO connection_reviews (connection_id, status, compliance_score) SELECT id, 'reviewed', 71 FROM connections WHERE client_org_id = $1`, e.silent)
	if todo(e.silentTok) != 1 || len(e.grants(e.silentTok)) != 1 {
		t.Error("a review finished later did not make the request visible")
	}

	// A no looks the same as no answer, and asking again does not undo it.
	id := e.grants(e.ownerTok)[0].(map[string]any)["id"].(string)
	e.call(http.MethodPatch, "/"+id, e.ownerTok, map[string]any{"status": "revoked"}, http.StatusOK)
	e.ask()
	after, _ := json.Marshal(e.call(http.MethodGet, "", e.askerTok, nil, http.StatusOK))
	if string(after) != string(raw) {
		t.Errorf("a refusal changed what the asker sees:\n%s\n%s", raw, after)
	}
	if got := e.grants(e.ownerTok); len(got) != 1 || got[0].(map[string]any)["status"] != "revoked" || len(e.inbox(e.ownerTok)) != 1 {
		t.Errorf("asking again reopened a refusal: %v", got)
	}
}

func TestSharedReviewShowsOnlyWhatTheOwnerChose(t *testing.T) {
	e := setupSharing(t)
	e.ask()
	id := e.grants(e.ownerTok)[0].(map[string]any)["id"].(string)
	path := "/" + id

	// Before the owner agrees, only the owner can open it.
	for who, token := range map[string]string{"asker": e.askerTok, "other member": e.silentTok, "vendor": e.supTok} {
		if code, res := e.doJSON(http.MethodGet, "/api/v1/review-sharing/grants"+path, token, nil); code != http.StatusNotFound {
			t.Errorf("%s opened an unanswered request: %d %v", who, code, res)
		}
		if code, res := e.doJSON(http.MethodPatch, "/api/v1/review-sharing/grants"+path, token, map[string]any{"status": "approved"}); code != http.StatusNotFound {
			t.Errorf("%s answered for the owner: %d %v", who, code, res)
		}
	}
	preview := e.call(http.MethodGet, path, e.ownerTok, nil, http.StatusOK)
	if preview["outcome"] != "reviewed_approved" || preview["score"] != 82.5 || preview["not_met_count"] != 3.0 || preview["notes"] != "" || len(preview["risks"].([]any)) != 2 {
		t.Errorf("owner preview = %v, want the latest review without the app's own note", preview)
	}

	e.call(http.MethodPatch, path, e.ownerTok, map[string]any{"status": "approved", "share_risks": false, "share_notes": true, "notes": " Good support, slow patches \n"}, http.StatusOK)
	got := e.call(http.MethodGet, path, e.askerTok, nil, http.StatusOK)
	if _, ok := got["risks"]; ok || got["notes"] != "Good support, slow patches" || got["score"] != 82.5 {
		t.Errorf("shared without risks = %v", got)
	}
	if n := e.inbox(e.askerTok); len(n) != 1 || !strings.Contains(n[0], "shared its review of") {
		t.Errorf("asker inbox = %v", n)
	}
	row := e.grants(e.askerTok)[0].(map[string]any)
	if row["owner_org_name"] != e.nameOf(e.owner) || row["outcome"] != "reviewed_approved" || row["score"] != 82.5 || row["is_owner"] != false {
		t.Errorf("asker row = %v", row)
	}

	// A changed choice applies at once and does not notify again.
	e.call(http.MethodPatch, path, e.ownerTok, map[string]any{"status": "approved", "share_risks": true, "share_notes": false}, http.StatusOK)
	got = e.call(http.MethodGet, path, e.askerTok, nil, http.StatusOK)
	raw, _ := json.Marshal(got)
	risks := got["risks"].([]any)
	if _, ok := got["notes"]; ok || len(risks) != 2 || risks[0].(map[string]any)["name"] != "One data centre" || strings.Contains(string(raw), "internal detail") || strings.Contains(string(raw), "Fixed long ago") {
		t.Errorf("shared without notes = %s", raw)
	}
	if n := e.inbox(e.askerTok); len(n) != 1 {
		t.Errorf("a changed choice notified again: %v", n)
	}
	if e.call(http.MethodGet, path, e.ownerTok, nil, http.StatusOK)["notes"] != "Good support, slow patches" {
		t.Error("notes that are no longer shared were lost for the owner")
	}

	// The notes stay on the owner's review, which its vendor cannot open.
	reviews := "/api/v1/connections/" + e.ownerConn + "/reviews"
	if code, res := e.doJSON(http.MethodGet, reviews, e.supTok, nil); code != http.StatusForbidden {
		t.Errorf("the vendor opened its client's reviews: %d %v", code, res)
	}
	if _, res := e.doJSON(http.MethodGet, reviews, e.ownerTok, nil); res["reviews"].([]any)[0].(map[string]any)["summary_notes"] != "Good support, slow patches" {
		t.Errorf("the notes were not saved with the review: %v", res)
	}

	e.call(http.MethodPatch, path, e.ownerTok, map[string]any{"status": "revoked"}, http.StatusOK)
	e.call(http.MethodGet, path, e.askerTok, nil, http.StatusNotFound)
	if len(e.grants(e.askerTok)) != 0 {
		t.Error("the review is still listed after sharing stopped")
	}
}

func TestReviewNotesNeverShareTheAppsOwnText(t *testing.T) {
	e := setupSharing(t)
	e.ask()
	path := "/" + e.grants(e.ownerTok)[0].(map[string]any)["id"].(string)
	e.exec(`INSERT INTO connection_reviews (connection_id, status, summary_notes) VALUES ($1, 'reviewed_approved', 'Executive Boss Approval (approved) by ceo@owner.test: fine')`, e.ownerConn)
	e.call(http.MethodPatch, path, e.ownerTok, map[string]any{"status": "approved"}, http.StatusOK)
	got := e.call(http.MethodGet, path, e.askerTok, nil, http.StatusOK)
	raw, _ := json.Marshal(got)
	if got["notes"] != "" || strings.Contains(string(raw), "ceo@") {
		t.Errorf("an executive's email was shared: %s", raw)
	}
	if got["score"] != nil || e.grants(e.askerTok)[0].(map[string]any)["score"] != nil {
		t.Errorf("a decision without an assessment was shown as a score of 0: %s", raw)
	}
}

func TestWhoCanAskForReviews(t *testing.T) {
	e := setupSharing(t)
	_, viewerTok := e.addMember(e.asker, "viewer")
	alone, _, aloneTok := e.newOrg("Alone", "client")
	ask := map[string]any{"supplier_org_id": e.supOrg}

	e.call(http.MethodPost, "", viewerTok, ask, http.StatusForbidden)
	e.call(http.MethodPost, "", aloneTok, ask, http.StatusForbidden) // not connected to the vendor
	e.exec(`INSERT INTO connections (client_org_id, supplier_org_id, mode) VALUES ($1, $2, 'network_invited')`, alone, e.supOrg)
	e.call(http.MethodPost, "", aloneTok, ask, http.StatusForbidden) // the vendor has not accepted
	e.exec(`UPDATE connections SET mode = 'network_connected' WHERE client_org_id = $1`, alone)
	e.call(http.MethodPost, "", aloneTok, ask, http.StatusConflict) // no group
	_, private := e.createPrivateVendor(e.askerTok, "Own record")
	e.call(http.MethodPost, "", e.askerTok, map[string]any{"supplier_org_id": private}, http.StatusForbidden)
	e.call(http.MethodPost, "", e.askerTok, map[string]any{"supplier_org_id": "x"}, http.StatusBadRequest)

	// Two shared groups still make one request, and the vendor itself is never asked.
	var second string
	if err := e.pool.QueryRow(e.ctx, `INSERT INTO communities (name, sector) VALUES ('Second ' || gen_random_uuid(), 'Test') RETURNING id`).Scan(&second); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = e.pool.Exec(e.ctx, `DELETE FROM communities WHERE id = $1`, second) })
	for _, org := range []string{e.asker, e.owner, e.supOrg} {
		e.exec(`INSERT INTO community_members (community_id, org_id) VALUES ($1, $2)`, second, org)
	}
	e.ask()
	e.ask()
	var rows, toVendor int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*), count(*) FILTER (WHERE owner_client_org_id = supplier_org_id) FROM review_sharing_grants WHERE recipient_client_org_id = $1`, e.asker).Scan(&rows, &toVendor); err != nil || rows != 2 || toVendor != 0 {
		t.Errorf("requests = %d (to the vendor %d) %v, want one for each of the 2 other members", rows, toVendor, err)
	}

	// Without a finished review there is nothing to share.
	var hidden string
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM review_sharing_grants WHERE owner_client_org_id = $1`, e.silent).Scan(&hidden); err != nil {
		t.Fatal(err)
	}
	e.call(http.MethodPatch, "/"+hidden, e.silentTok, map[string]any{"status": "approved"}, http.StatusConflict)
}

func TestLeavingACommunityWithdrawsUnansweredRequests(t *testing.T) {
	e := setupSharing(t)
	e.ask()
	move := func(token, action string) {
		t.Helper()
		if code, res := e.doJSON(http.MethodPost, "/api/v1/communities/"+e.community+"/"+action, token, nil); code != http.StatusOK {
			t.Fatalf("%s: %d %v", action, code, res)
		}
	}
	waiting := func(want int, when string) {
		t.Helper()
		_, todo := e.doJSON(http.MethodGet, "/api/v1/action-centre", e.ownerTok, nil)
		if list, tasks := len(e.grants(e.ownerTok)), len(todo["review_requests"].([]any)); list != want || tasks != want {
			t.Errorf("%s: %d requests and %d tasks, want %d", when, list, tasks, want)
		}
	}
	asked := func() int {
		t.Helper()
		return len(e.call(http.MethodGet, "", e.askerTok, nil, http.StatusOK)["asked"].([]any))
	}

	waiting(1, "after asking")
	move(e.askerTok, "leave")
	waiting(0, "after the asker left")
	// The asker must not learn from its own list that somebody said no.
	if n := asked(); n != 1 {
		t.Errorf("the asker sees %d vendors it asked about, want 1", n)
	}
	move(e.askerTok, "join")
	waiting(1, "after the asker came back")
	move(e.ownerTok, "leave")
	waiting(0, "after the owner left")
	move(e.ownerTok, "join")

	id := e.grants(e.ownerTok)[0].(map[string]any)["id"].(string)
	e.call(http.MethodPatch, "/"+id, e.ownerTok, map[string]any{"status": "approved"}, http.StatusOK)
	move(e.askerTok, "leave")
	move(e.ownerTok, "leave")
	e.call(http.MethodGet, "/"+id, e.askerTok, nil, http.StatusOK)
	if n := len(e.grants(e.ownerTok)); n != 1 {
		t.Errorf("the owner sees %d shared reviews after leaving, want 1 it can still stop", n)
	}
	e.call(http.MethodPatch, "/"+id, e.ownerTok, map[string]any{"status": "revoked"}, http.StatusOK)
	e.call(http.MethodGet, "/"+id, e.askerTok, nil, http.StatusNotFound)
}
