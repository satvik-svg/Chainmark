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

	grade := "A"
	tlsValid := true
	if daysLeft <= 0 {
		grade = "F"
		tlsValid = false
	} else if state.Version < tls.VersionTLS12 {
		grade = "D"
		tlsValid = false
	} else if daysLeft < 14 {
		grade = "C"
	} else if daysLeft < 30 || state.Version == tls.VersionTLS12 {
		grade = "B"
	}
	findings["tls_valid"] = tlsValid
	return ScanResultItem{ScanType: "tls", Grade: grade, Findings: findings}
}

func tlsVersionName(v uint16) string {
	switch v {
	case tls.VersionTLS13:
		return "TLS 1.3"
	case tls.VersionTLS12:
		return "TLS 1.2"
	case tls.VersionTLS11:
		return "TLS 1.1"
	case tls.VersionTLS10:
		return "TLS 1.0"
	default:
		return "Unknown"
	}
}

func scanHTTPHeaders(ctx context.Context, host string) ScanResultItem {
	findings := map[string]any{"host": host, "http_headers_strong": false}
	client := &http.Client{
		Timeout: 6 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			return nil
		},
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "https://"+host, nil)
	req.Header.Set("User-Agent", "Chainmark-ExternalScanner/1.0")

	resp, err := client.Do(req)
	if err != nil {
		findings["error"] = err.Error()
		return ScanResultItem{ScanType: "http_headers", Grade: "F", Findings: findings}
	}
	defer resp.Body.Close()

	checks := []string{
		"Strict-Transport-Security",
		"Content-Security-Policy",
		"X-Frame-Options",
		"X-Content-Type-Options",
		"Referrer-Policy",
	}
	present := map[string]bool{}
	score := 0
	for _, h := range checks {
		v := resp.Header.Get(h)
		ok := strings.TrimSpace(v) != ""
		present[h] = ok
		if ok {
			score++
		}
	}
	findings["status_code"] = resp.StatusCode
	findings["headers_present"] = present
	findings["headers_score"] = fmt.Sprintf("%d/%d", score, len(checks))
	findings["http_headers_strong"] = present["Strict-Transport-Security"] && score >= 3

	grade := "F"
	switch {
	case score == 5:
		grade = "A"
	case score == 4:
		grade = "B"
	case score == 3:
		grade = "C"
	case score >= 1:
		grade = "D"
	}
	return ScanResultItem{ScanType: "http_headers", Grade: grade, Findings: findings}
}

func scanDNSEmail(ctx context.Context, host string) ScanResultItem {
	findings := map[string]any{
		"host":           host,
		"spf_present":    false,
		"dmarc_present":  false,
		"dmarc_policy":   "none",
		"dmarc_enforced": false,
		"caa_present":    false,
	}

	lookupCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	txts, err := net.DefaultResolver.LookupTXT(lookupCtx, host)
	if err == nil {
		for _, t := range txts {
			lt := strings.ToLower(t)
			if strings.HasPrefix(lt, "v=spf1") {
				findings["spf_present"] = true
				findings["spf_record"] = t
				findings["spf_strict"] = strings.Contains(lt, "-all") || strings.Contains(lt, "~all")
			}
		}
	}

	dmarcTxts, err := net.DefaultResolver.LookupTXT(lookupCtx, "_dmarc."+host)
	dmarcPolicy := "missing"
	if err == nil {
		for _, t := range dmarcTxts {
			lt := strings.ToLower(t)
			if strings.HasPrefix(lt, "v=dmarc1") {
				findings["dmarc_present"] = true
				findings["dmarc_record"] = t
				switch {
				case strings.Contains(lt, "p=reject"):
					dmarcPolicy = "reject"
				case strings.Contains(lt, "p=quarantine"):
					dmarcPolicy = "quarantine"
				case strings.Contains(lt, "p=none"):
					dmarcPolicy = "none"
				}
			}
		}
	}
	findings["dmarc_policy"] = dmarcPolicy
	dmarcEnforced := dmarcPolicy == "reject" || dmarcPolicy == "quarantine"
	findings["dmarc_enforced"] = dmarcEnforced

	mxs, err := net.DefaultResolver.LookupMX(lookupCtx, host)
	if err == nil {
		findings["mx_count"] = len(mxs)
	}

	spfOK, _ := findings["spf_present"].(bool)
	grade := "F"
	switch {
	case spfOK && dmarcPolicy == "reject":
		grade = "A"
	case spfOK && dmarcPolicy == "quarantine":
