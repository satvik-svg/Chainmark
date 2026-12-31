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
	AssetID     string         `json:"asset_id"`
	Domain      string         `json:"domain"`
	TLS         ScanResultItem `json:"tls"`
	HTTPHeaders ScanResultItem `json:"http_headers"`
	DNSEmail    ScanResultItem `json:"dns_email"`
	Ports       ScanResultItem `json:"ports"`
	ScannedAt   time.Time      `json:"scanned_at"`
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
	// Explicitly block cloud metadata 169.254.169.254, CGNAT 100.64.0.0/10,
	// "this network" 0.0.0.0/8, IETF protocol assignments 192.0.0.0/24,
	// benchmarking 198.18.0.0/15 and reserved 240.0.0.0/4.
	if ip4 := ip.To4(); ip4 != nil {
		switch {
		case ip4[0] == 169 && ip4[1] == 254,
			ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127,
			ip4[0] == 0,
			ip4[0] == 192 && ip4[1] == 0 && ip4[2] == 0,
			ip4[0] == 198 && (ip4[1] == 18 || ip4[1] == 19),
			ip4[0] >= 240:
			return true
		}
		return false
	}
	// NAT64 (64:ff9b::/96) embeds an IPv4 address; judge the embedded one.
	if len(ip) == net.IPv6len && ip[0] == 0x00 && ip[1] == 0x64 && ip[2] == 0xff && ip[3] == 0x9b {
		allZero := true
		for _, b := range ip[4:12] {
			if b != 0 {
				allZero = false
				break
			}
		}
		if allZero {
			return isBlockedIP(net.IPv4(ip[12], ip[13], ip[14], ip[15]))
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
		wg         sync.WaitGroup
		tlsRes     ScanResultItem
		headersRes ScanResultItem
		dnsRes     ScanResultItem
		portsRes   ScanResultItem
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
	dialer := SafeDialer(5 * time.Second)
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
	client := NewSafeHTTPClient(6*time.Second, 4)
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

	dmarc := discoverDMARC(lookupCtx, host, net.DefaultResolver.LookupTXT)
	dmarcPolicy := dmarc.Policy
	if dmarc.Record != "" {
		findings["dmarc_present"] = true
		findings["dmarc_record"] = dmarc.Record
		findings["dmarc_source_domain"] = dmarc.SourceDomain
		findings["dmarc_inherited"] = dmarc.Inherited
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
		grade = "B"
	case spfOK && dmarcPolicy == "none":
		grade = "C"
	case spfOK || dmarcEnforced:
		grade = "D"
	}

	return ScanResultItem{ScanType: "dns_email", Grade: grade, Findings: findings}
}

// dmarcWalkLabels is how many labels a long name is cut to after the first
// query, so the walk up the DNS tree makes at most eight lookups (DMARCbis).
const dmarcWalkLabels = 7

type dmarcResult struct {
	Policy       string // reject, quarantine, none, or missing
	Record       string // the raw TXT record that applies, if any
	SourceDomain string // the domain the record was published on
	Inherited    bool   // true when the record came from a parent domain
}

type txtLookupFunc func(ctx context.Context, name string) ([]string, error)

// discoverDMARC finds the DMARC policy that applies to host. A host without its
// own _dmarc record is covered by the nearest parent domain that has one
// (RFC 7489 section 6.6.3), and a parent's record applies to subdomains through
// its sp= tag, falling back to p= when sp= is absent (section 6.3).
func discoverDMARC(ctx context.Context, host string, lookup txtLookupFunc) dmarcResult {
	labels := strings.Split(strings.TrimSuffix(strings.ToLower(host), "."), ".")
	if len(labels) < 2 {
		return dmarcResult{Policy: "missing"}
	}
	// The host itself first, then each parent down to, but never including, the TLD.
	candidates := []string{strings.Join(labels, ".")}
	start := 1
	if len(labels) > dmarcWalkLabels+1 {
		start = len(labels) - dmarcWalkLabels
	}
	for i := start; i < len(labels)-1; i++ {
		candidates = append(candidates, strings.Join(labels[i:], "."))
	}
	for i, domain := range candidates {
		txts, err := lookup(ctx, "_dmarc."+domain)
		if err != nil {
			continue
		}
		for _, t := range txts {
			tags, ok := parseDMARCRecord(t)
			if !ok {
				continue
			}
			inherited := i > 0
			policy := tags["p"]
			if inherited && tags["sp"] != "" {
				policy = tags["sp"]
			}
			switch policy {
			case "reject", "quarantine", "none":
			default:
				policy = "missing"
			}
			return dmarcResult{Policy: policy, Record: t, SourceDomain: domain, Inherited: inherited}
		}
	}
	return dmarcResult{Policy: "missing"}
}

// parseDMARCRecord splits a DMARC TXT record into lowercase tag/value pairs.
// It reports false when the record does not start with v=DMARC1.
func parseDMARCRecord(record string) (map[string]string, bool) {
	tags := map[string]string{}
	for _, part := range strings.Split(record, ";") {
		key, value, found := strings.Cut(part, "=")
		if !found {
			continue
		}
		key = strings.ToLower(strings.TrimSpace(key))
		if _, seen := tags[key]; !seen {
			tags[key] = strings.ToLower(strings.TrimSpace(value))
		}
	}
	first, _, _ := strings.Cut(record, ";")
	firstKey, firstValue, _ := strings.Cut(first, "=")
	if !strings.EqualFold(strings.TrimSpace(firstKey), "v") || !strings.EqualFold(strings.TrimSpace(firstValue), "DMARC1") {
		return nil, false
	}
	return tags, true
}

func scanPorts(ctx context.Context, ip string) ScanResultItem {
	// Strictly non-intrusive bounded TCP connect check for sensitive admin/DB ports
	sensitivePorts := []struct {
		Port int
		Name string
	}{
		{21, "FTP"},
		{22, "SSH"},
		{23, "Telnet"},
		{3306, "MySQL"},
		{3389, "RDP"},
		{5432, "PostgreSQL"},
		{6379, "Redis"},
		{9200, "Elasticsearch"},
		{27017, "MongoDB"},
	}

	var (
		mu        sync.Mutex
		wg        sync.WaitGroup
		openPorts []map[string]any
	)
	for _, p := range sensitivePorts {
		wg.Add(1)
		go func(port int, name string) {
			defer wg.Done()
			d := net.Dialer{Timeout: 1200 * time.Millisecond}
			conn, err := d.DialContext(ctx, "tcp", net.JoinHostPort(ip, fmt.Sprintf("%d", port)))
			if err == nil {
				_ = conn.Close()
				mu.Lock()
				openPorts = append(openPorts, map[string]any{"port": port, "service": name})
				mu.Unlock()
			}
		}(p.Port, p.Name)
	}
	wg.Wait()

	grade := "A"
	if len(openPorts) > 0 {
		grade = "D"
		for _, op := range openPorts {
			svc, _ := op["service"].(string)
			if svc == "MySQL" || svc == "PostgreSQL" || svc == "Redis" || svc == "MongoDB" || svc == "Elasticsearch" || svc == "Telnet" {
				grade = "F"
				break
			}
		}
	}

	findings := map[string]any{
		"target_ip":                 ip,
		"exposed_sensitive_ports":   openPorts,
		"no_exposed_critical_ports": len(openPorts) == 0,
	}
	return ScanResultItem{
		ScanType:       "ports",
		Grade:          grade,
		OpenPortsCount: len(openPorts),
		Findings:       findings,
	}
}

func PersistScanSummary(ctx context.Context, pool *pgxpool.Pool, assetID string, summary *ScanSummary) error {
	items := []ScanResultItem{summary.TLS, summary.HTTPHeaders, summary.DNSEmail, summary.Ports}
	for _, item := range items {
		b, _ := json.Marshal(item.Findings)
		_, err := pool.Exec(ctx, `
			INSERT INTO external_scan_results (asset_id, scan_type, grade, open_ports_count, findings_json, scanned_at)
			VALUES ($1, $2, $3, $4, $5::jsonb, $6)
		`, assetID, item.ScanType, item.Grade, item.OpenPortsCount, string(b), summary.ScannedAt)
		if err != nil {
			return err
		}
	}
	return nil
}

// LatestSignalsForSupplier returns boolean check signals keyed by scanner_check_key (tls_valid, dmarc_enforced, etc.)
func LatestSignalsForSupplier(ctx context.Context, pool *pgxpool.Pool, supplierOrgID string) (map[string]bool, map[string]string, error) {
	signals := map[string]bool{}
	details := map[string]string{}

	rows, err := pool.Query(ctx, `
		SELECT DISTINCT ON (r.scan_type) r.scan_type, r.grade, r.findings_json, a.value
		FROM external_scan_results r
		JOIN external_assets a ON a.id = r.asset_id
		WHERE a.supplier_org_id = $1 AND a.status = 'active'
		ORDER BY r.scan_type, r.scanned_at DESC
	`, supplierOrgID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var scanType, grade, host string
		var raw []byte
		if err := rows.Scan(&scanType, &grade, &raw, &host); err != nil {
			return nil, nil, err
		}
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			return nil, nil, err
		}
		switch scanType {
		case "tls":
			if ok, exists := m["tls_valid"].(bool); exists {
				signals["tls_valid"] = ok
				details["tls_valid"] = fmt.Sprintf("Live TLS scan on %s returned grade %s (%v)", host, grade, m["tls_version"])
			}
		case "dns_email":
			if ok, exists := m["dmarc_enforced"].(bool); exists {
				signals["dmarc_enforced"] = ok
				source := ""
				if inherited, _ := m["dmarc_inherited"].(bool); inherited {
					source = fmt.Sprintf(" inherited from %v", m["dmarc_source_domain"])
				}
				details["dmarc_enforced"] = fmt.Sprintf("Live DNS scan on %s found DMARC policy=%v%s (SPF=%v, grade %s)", host, m["dmarc_policy"], source, m["spf_present"], grade)
			}
		case "http_headers":
			ok, exists := m["http_headers_strong"].(bool)
			if !exists && grade != "" {
				ok = grade == "A" || grade == "B"
				exists = true
			}
			if exists {
				signals["http_headers_strong"] = ok
				details["http_headers_strong"] = fmt.Sprintf("Live HTTP header scan on %s scored %v (grade %s)", host, m["headers_score"], grade)
			}
		case "ports":
			if ok, exists := m["no_exposed_critical_ports"].(bool); exists {
				signals["no_exposed_critical_ports"] = ok
				portSummary := "none"
				if rawPorts, ok := m["exposed_sensitive_ports"].([]any); ok && len(rawPorts) > 0 {
					var parts []string
					for _, rp := range rawPorts {
						if pm, ok := rp.(map[string]any); ok {
							parts = append(parts, fmt.Sprintf("%v (%v)", pm["port"], pm["service"]))
						}
					}
					if len(parts) > 0 {
						portSummary = strings.Join(parts, ", ")
					}
				}
				details["no_exposed_critical_ports"] = fmt.Sprintf("Live port scan on %s returned grade %s (exposed ports: %s)", host, grade, portSummary)
			}
		}
	}
	return signals, details, rows.Err()
}
