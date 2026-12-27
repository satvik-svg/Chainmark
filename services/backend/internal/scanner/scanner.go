package scanner

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type ScanSummary struct {
	AssetID        string         `json:"asset_id"`
	Domain         string         `json:"domain"`
	TLS            ScanResultItem `json:"tls"`
	HTTPHeaders    ScanResultItem `json:"http_headers"`
	DNSEmail       ScanResultItem `json:"dns_email"`
	Ports          ScanResultItem `json:"ports"`
	ScannedAt      time.Time      `json:"scanned_at"`
}

type ScanResultItem struct {
	ScanType       string         `json:"scan_type"`
	Grade          string         `json:"grade"`
	OpenPortsCount int            `json:"open_ports_count"`
	Findings       map[string]any `json:"findings"`
}

// ValidatePublicHost blocks SSRF to RFC1918, loopback, link-local, metadata, and multicast IPs.
func ValidatePublicHost(ctx context.Context, rawHost string) (string, []net.IP, error) {
	host := strings.TrimSpace(strings.ToLower(rawHost))
	host = strings.TrimPrefix(host, "https://")
	host = strings.TrimPrefix(host, "http://")
	if idx := strings.Index(host, "/"); idx != -1 {
		host = host[:idx]
	}
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	if host == "" || strings.Contains(host, " ") || host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return "", nil, errors.New("invalid or private host blocked by SSRF guard")
	}

	var ips []net.IP
	if parsed := net.ParseIP(host); parsed != nil {
		ips = []net.IP{parsed}
	} else {
		lookupCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
		defer cancel()
		addrs, err := net.DefaultResolver.LookupIPAddr(lookupCtx, host)
		if err != nil || len(addrs) == 0 {
			return "", nil, fmt.Errorf("DNS resolution failed for %s: %w", host, err)
		}
		for _, a := range addrs {
			ips = append(ips, a.IP)
		}
	}

	for _, ip := range ips {
		if isBlockedIP(ip) {
			return "", nil, fmt.Errorf("target IP %s is in a blocked private/internal range", ip.String())
		}
	}
	return host, ips, nil
}

func isBlockedIP(ip net.IP) bool {
	if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return true
	}
	// Explicitly block cloud metadata 169.254.169.254 and CGNAT 100.64.0.0/10
	if ip4 := ip.To4(); ip4 != nil {
		if ip4[0] == 169 && ip4[1] == 254 {
			return true
		}
		if ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127 {
			return true
		}
	}
	return false
}

func ScanDomain(ctx context.Context, rawHost string) (*ScanSummary, error) {
	host, ips, err := ValidatePublicHost(ctx, rawHost)
	if err != nil {
		return nil, err
	}

	var (
		wg          sync.WaitGroup
		tlsRes      ScanResultItem
		headersRes  ScanResultItem
		dnsRes      ScanResultItem
		portsRes    ScanResultItem
	)

	wg.Add(4)
	go func() { defer wg.Done(); tlsRes = scanTLS(ctx, host) }()
	go func() { defer wg.Done(); headersRes = scanHTTPHeaders(ctx, host) }()
	go func() { defer wg.Done(); dnsRes = scanDNSEmail(ctx, host) }()
	go func() { defer wg.Done(); portsRes = scanPorts(ctx, ips[0].String()) }()
	wg.Wait()

	return &ScanSummary{
		Domain:      host,
		TLS:         tlsRes,
		HTTPHeaders: headersRes,
		DNSEmail:    dnsRes,
		Ports:       portsRes,
		ScannedAt:   time.Now().UTC(),
	}, nil
}

func scanTLS(ctx context.Context, host string) ScanResultItem {
	findings := map[string]any{"host": host, "tls_valid": false}
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	conn, err := tls.DialWithDialer(dialer, "tcp", net.JoinHostPort(host, "443"), &tls.Config{
		ServerName: host,
		MinVersion: tls.VersionTLS10,
	})
	if err != nil {
		findings["error"] = err.Error()
		return ScanResultItem{ScanType: "tls", Grade: "F", Findings: findings}
	}
	defer conn.Close()

	state := conn.ConnectionState()
	versionName := tlsVersionName(state.Version)
	findings["tls_version"] = versionName
	findings["cipher_suite"] = tls.CipherSuiteName(state.CipherSuite)

	if len(state.PeerCertificates) == 0 {
		findings["error"] = "no peer certificates presented"
		return ScanResultItem{ScanType: "tls", Grade: "F", Findings: findings}
	}

	leaf := state.PeerCertificates[0]
	daysLeft := int(time.Until(leaf.NotAfter).Hours() / 24)
	findings["issuer"] = leaf.Issuer.CommonName
	findings["subject"] = leaf.Subject.CommonName
	findings["expires_at"] = leaf.NotAfter.UTC().Format(time.RFC3339)
	findings["days_until_expiry"] = daysLeft
	findings["expired"] = daysLeft <= 0
