package server

import "testing"

func TestValidatePassword(t *testing.T) {
	cases := []struct {
		pw, email string
		ok        bool
	}{
		{"12345678", "a@b.co", false},
		{"password", "a@b.co", false},
		{"Password2026!", "a@b.co", false},
		{"chainmark123", "a@b.co", false},
		{"aaaaaaaaaa", "a@b.co", false},
		{"short", "a@b.co", false},
		{"alexmorgan-77!", "alexmorgan@corp.com", false},
		{"Harbour-Lantern-58", "alex@corp.com", true},
		{"TestPass123!", "buyer@example.test", true},
	}
	for _, c := range cases {
		if err := validatePassword(c.pw, c.email); (err == nil) != c.ok {
			t.Errorf("validatePassword(%q, %q) = %v, want ok=%v", c.pw, c.email, err, c.ok)
		}
	}
}

func TestMinRole(t *testing.T) {
	cases := [][3]string{
		{"admin", "owner", "admin"},
		{"admin", "analyst", "analyst"},
		{"viewer", "owner", "viewer"},
		{"analyst", "admin", "analyst"},
	}
	for _, c := range cases {
		if got := minRole(c[0], c[1]); got != c[2] {
			t.Errorf("minRole(%s, %s) = %s, want %s", c[0], c[1], got, c[2])
		}
	}
}
