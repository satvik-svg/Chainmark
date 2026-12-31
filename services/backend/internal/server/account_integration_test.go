package server

import (
	"net/http"
	"testing"

	"chainmark/backend/internal/crypto"
)

func TestEveryoneCanChangeTheirOwnAccount(t *testing.T) {
	env := setupTestEnv(t)
	for _, role := range []string{"viewer", "analyst", "admin"} {
		user, token := env.addMember(env.buyerOrg, role)
		other, _ := crypto.RandomToken(32)
		if _, err := env.pool.Exec(env.ctx, `INSERT INTO sessions (user_id, active_org_id, token_hash, mfa_verified, expires_at) VALUES ($1, $2, $3, TRUE, NOW() + INTERVAL '1 hour')`, user, env.buyerOrg, crypto.SHA256Hex(other)); err != nil {
			t.Fatal(err)
		}
		save := func(body map[string]any, want int) {
			t.Helper()
			if code, res := env.doJSON(http.MethodPatch, "/api/v1/auth/account", token, body); code != want {
				t.Fatalf("%s: got %d %v, want %d", role, code, res, want)
			}
		}
		signedIn := func(token string) bool {
			code, _ := env.doJSON(http.MethodGet, "/api/v1/auth/session", token, nil)
			return code == http.StatusOK
		}
		name := func() (s string) {
			_ = env.pool.QueryRow(env.ctx, `SELECT full_name FROM users WHERE id = $1`, user).Scan(&s)
			return
		}

		save(map[string]any{"full_name": "Ada Lind"}, http.StatusOK)
		if name() != "Ada Lind" || !signedIn(other) {
			t.Errorf("%s: name = %q, other device signed in = %v", role, name(), signedIn(other))
		}
		save(map[string]any{"full_name": "Not Saved", "current_password": "wrong", "new_password": "Harbour-94-lantern"}, http.StatusUnauthorized)
		if name() != "Ada Lind" {
			t.Errorf("%s: a wrong password still saved the name", role)
		}
		save(map[string]any{"current_password": "TestPass123!", "new_password": "Harbour-94-lantern"}, http.StatusOK)
		if !signedIn(token) || signedIn(other) {
			t.Errorf("%s: this device signed in = %v, other device signed in = %v", role, signedIn(token), signedIn(other))
		}
		if name() != "Ada Lind" {
			t.Errorf("%s: changing the password changed the name", role)
		}
	}
}

func TestGuessingTheCurrentPasswordIsLimited(t *testing.T) {
	env := setupTestEnv(t)
	last := 0
	for i := 0; i < 11; i++ {
		last, _ = env.doJSON(http.MethodPatch, "/api/v1/auth/account", env.buyerTok, map[string]any{"current_password": "guess", "new_password": "Harbour-94-lantern"})
	}
	if last != http.StatusTooManyRequests {
		t.Errorf("11th guess: got %d, want 429", last)
	}
}
