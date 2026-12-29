package scanner

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestBlockInternalControl(t *testing.T) {
	blocked := []string{"127.0.0.1:80", "10.1.2.3:443", "169.254.169.254:80", "192.168.1.1:80", "[::1]:80", "100.64.0.1:80", "0.0.0.0:80", "[64:ff9b::7f00:1]:80"}
	for _, addr := range blocked {
		if err := blockInternalControl("tcp", addr, nil); err == nil {
			t.Errorf("%s should be blocked", addr)
		}
	}
	for _, addr := range []string{"8.8.8.8:443", "[2606:4700:4700::1111]:443"} {
		if err := blockInternalControl("tcp", addr, nil); err != nil {
			t.Errorf("%s should be allowed: %v", addr, err)
		}
	}
}

// A public hostname may redirect to, or re-resolve to, an internal address.
// The safe client must refuse the connection itself, not just the first URL.
func TestSafeHTTPClientRefusesInternalTargets(t *testing.T) {
	internal := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("secret metadata"))
	}))
	defer internal.Close()

	resp, err := NewSafeHTTPClient(2*time.Second, 3).Get(internal.URL)
	if err == nil {
		resp.Body.Close()
		t.Fatal("safe client reached a loopback server")
	}
	if !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("want ErrBlockedAddress, got %v", err)
	}
}
