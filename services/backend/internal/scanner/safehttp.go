package scanner

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"syscall"
	"time"
)

// ErrBlockedAddress is returned when an outbound connection would reach a
// loopback, private, link-local, metadata or otherwise internal address.
var ErrBlockedAddress = errors.New("outbound connection to an internal address blocked by SSRF guard")

// blockInternalControl runs after DNS resolution, against the exact IP being
// dialled. Checking here (not only before the request) also covers redirects and
// DNS rebinding, where a hostname resolves publicly once and internally later.
func blockInternalControl(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return ErrBlockedAddress
	}
	ip := net.ParseIP(host)
	if ip == nil || isBlockedIP(ip) {
		return fmt.Errorf("%w (%s)", ErrBlockedAddress, host)
	}
	return nil
}

// SafeDialer returns a dialer that refuses internal addresses at connect time.
func SafeDialer(timeout time.Duration) *net.Dialer {
	return &net.Dialer{Timeout: timeout, Control: blockInternalControl}
}

// NewSafeHTTPClient builds an HTTP client for user-supplied URLs (trust centres,
// webhooks, chat integrations, Jira). It never uses an environment proxy, refuses
// internal addresses on every connection and follows at most maxRedirects
// redirects, each of which must stay on http or https.
func NewSafeHTTPClient(timeout time.Duration, maxRedirects int) *http.Client {
	dialer := SafeDialer(10 * time.Second)
	transport := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return dialer.DialContext(ctx, network, addr)
		},
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          10,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   8 * time.Second,
		ResponseHeaderTimeout: timeout,
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > maxRedirects {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
				return errors.New("redirect to a non-HTTP scheme blocked")
			}
			return nil
		},
	}
}
