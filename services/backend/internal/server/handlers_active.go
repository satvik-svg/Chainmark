package server

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/scanner"
	"chainmark/backend/internal/scoring"
)

// ============================================================================
// SUPPLY CHAIN 4TH/NTH-PARTY GRAPH & CONCENTRATION RISK ANALYTICS
// ============================================================================

func (s *Server) handleListOwnCriticalSuppliers(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	targetOrg := ac.ActiveOrgID
	if qOrg := strings.TrimSpace(r.URL.Query().Get("org_id")); qOrg != "" && qOrg != ac.ActiveOrgID {
		if !isValidUUID(qOrg) {
			writeError(w, http.StatusBadRequest, "invalid org_id")
			return
		}
		var allowed bool
		_ = s.pool.QueryRow(r.Context(), `
			SELECT EXISTS(
				SELECT 1 FROM organisations WHERE id = $1 AND private_owner_org_id = $2
				UNION ALL
				SELECT 1 FROM connections WHERE client_org_id = $2 AND supplier_org_id = $1 AND mode IN ('private_only', 'network_connected', 'network_invited')
			)
		`, qOrg, ac.ActiveOrgID).Scan(&allowed)
		if !allowed {
			writeError(w, http.StatusForbidden, "not authorised to view dependencies for that organisation")
			return
		}
		targetOrg = qOrg
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT e.id, e.supplier_org_id, o.name, COALESCE(o.primary_domain, ''), e.service_description, e.criticality, e.created_at
		FROM critical_supplier_edges e
		JOIN organisations o ON o.id = e.supplier_org_id
		WHERE e.org_id = $1
		ORDER BY e.created_at DESC
	`, targetOrg)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, sid, name, dom, desc, crit string
		var ts time.Time
		if rows.Scan(&id, &sid, &name, &dom, &desc, &crit, &ts) == nil {
			out = append(out, map[string]any{
				"id": id, "supplier_org_id": sid, "supplier_name": name, "domain": dom,
				"service_description": desc, "criticality": crit, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"critical_suppliers": out})
}

func (s *Server) handleAddOwnCriticalSupplier(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		OrgID              string `json:"org_id"` // optional: defaults to active org (or a private supplier owned by active org)
		SupplierOrgID      string `json:"supplier_org_id"`
		SupplierName       string `json:"supplier_name"`
		SupplierDomain     string `json:"supplier_domain"`
		ServiceDescription string `json:"service_description"`
		Criticality        string `json:"criticality"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	ownerOrg := ac.ActiveOrgID
	if req.OrgID != "" {
		// Allow declaring sub-suppliers on behalf of a private vendor owned by the client
		var ok bool
		_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM organisations WHERE id = $1 AND (id = $2 OR private_owner_org_id = $2))`, req.OrgID, ac.ActiveOrgID).Scan(&ok)
		if !ok {
			writeError(w, http.StatusForbidden, "Only the vendor can declare its own dependencies unless this is your private record")
			return
		}
		ownerOrg = req.OrgID
	}
	if req.Criticality == "" {
		req.Criticality = "high"
	}
	if req.Criticality != "critical" && req.Criticality != "high" && req.Criticality != "medium" && req.Criticality != "low" {
		writeError(w, http.StatusBadRequest, "criticality must be critical, high, medium, or low")
		return
	}
	if len(req.SupplierName) > 120 || len(req.ServiceDescription) > 300 {
		writeError(w, http.StatusBadRequest, "supplier_name (<=120) or service_description (<=300) is too long")
		return
	}

	supplierID := req.SupplierOrgID
	if supplierID != "" {
		// Edges may point at network organisations or at the caller's own private
		// records, never at another client's private vendor record.
		var ok bool
		if !isValidUUID(supplierID) || s.pool.QueryRow(r.Context(), `
			SELECT EXISTS(SELECT 1 FROM organisations WHERE id = $1 AND (is_private_record = FALSE OR private_owner_org_id = $2))
		`, supplierID, ac.ActiveOrgID).Scan(&ok) != nil || !ok {
			writeError(w, http.StatusBadRequest, "invalid supplier_org_id")
			return
		}
	}
	if supplierID == "" && strings.TrimSpace(req.SupplierName) != "" {
		norm := normalizeOrgName(req.SupplierName)
		dom := strings.ToLower(strings.TrimSpace(req.SupplierDomain))
		_ = s.pool.QueryRow(r.Context(), `
			SELECT id FROM organisations WHERE is_private_record = FALSE AND (normalized_name = $1 OR ($2 <> '' AND primary_domain = $2)) LIMIT 1
		`, norm, dom).Scan(&supplierID)
		if supplierID == "" {
			slug := fmt.Sprintf("sub-%s-%d", norm, time.Now().UnixNano()%1000000)
			err := s.pool.QueryRow(r.Context(), `
				INSERT INTO organisations (name, slug, normalized_name, primary_domain, org_type, is_verified_client, is_private_record)
				VALUES ($1, $2, $3, NULLIF($4, ''), 'supplier', FALSE, FALSE) RETURNING id
			`, req.SupplierName, slug, norm, dom).Scan(&supplierID)
			if err != nil {
				writeServerError(w, err, "request failed; please try again")
				return
			}
		}
	}
	if supplierID == "" {
		writeError(w, http.StatusBadRequest, "supplier_org_id or supplier_name is required")
		return
	}
	if supplierID == ownerOrg {
		writeError(w, http.StatusBadRequest, "an organisation cannot depend on itself")
		return
	}

	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO critical_supplier_edges (org_id, supplier_org_id, service_description, criticality)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (org_id, supplier_org_id, COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid))
		DO UPDATE SET service_description = EXCLUDED.service_description, criticality = EXCLUDED.criticality
		RETURNING id
	`, ownerOrg, supplierID, req.ServiceDescription, req.Criticality).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "supply_chain.edge_added", "critical_supplier_edge", id, map[string]string{"from": ownerOrg, "to": supplierID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "supplier_org_id": supplierID})
}

func (s *Server) handleDeleteOwnCriticalSupplier(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	_, err := s.pool.Exec(r.Context(), `DELETE FROM critical_supplier_edges WHERE id = $1 AND org_id = $2`, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// Multi-hop Postgres WITH RECURSIVE graph (3rd -> 4th -> 5th party) + Concentration Risk bottlenecks!
func (s *Server) handleGetNetworkGraph(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	depth := 4
	if d, err := strconv.Atoi(r.URL.Query().Get("depth")); err == nil && d >= 1 && d <= 6 {
		depth = d
	}

	// Combine Client's active connections (hop 1) + declared critical_supplier_edges (hops 1..N)
	rows, err := s.pool.Query(r.Context(), `
		WITH RECURSIVE all_edges AS (
			-- Hop 1: the caller's own vendors. Other organisations' vendor lists
			-- (including their private records) are never traversed. An invite
			-- that has not been accepted yet is shown but not expanded further.
			SELECT client_org_id AS from_id, supplier_org_id AS to_id, criticality, 'Direct Vendor'::text AS label,
			       mode IN ('private_only', 'network_connected') AS expand
			FROM connections
			WHERE client_org_id = $1 AND mode IN ('private_only', 'network_connected', 'network_invited')
			UNION
			-- Deeper hops: sub-suppliers each organisation chose to declare, minus
			-- edges that touch someone else's private vendor record.
			SELECT e.org_id AS from_id, e.supplier_org_id AS to_id, e.criticality,
			       COALESCE(NULLIF(e.service_description, ''), 'Critical Sub-Supplier') AS label, TRUE AS expand
			FROM critical_supplier_edges e
			JOIN organisations fo ON fo.id = e.org_id
			JOIN organisations so ON so.id = e.supplier_org_id
			WHERE (fo.is_private_record = FALSE OR fo.private_owner_org_id = $1)
			  AND (so.is_private_record = FALSE OR so.private_owner_org_id = $1)
		),
		walk(from_id, to_id, criticality, label, hop, path, expand) AS (
			SELECT e.from_id, e.to_id, e.criticality, e.label, 1, ARRAY[e.from_id, e.to_id], e.expand
			FROM all_edges e
			WHERE e.from_id = $1
			UNION ALL
			SELECT e.from_id, e.to_id, e.criticality, e.label, w.hop + 1, w.path || e.to_id, e.expand
			FROM all_edges e
			JOIN walk w ON e.from_id = w.to_id
			WHERE w.expand AND w.hop < $2 AND NOT (e.to_id = ANY(w.path))
		)
		SELECT DISTINCT w.from_id, fo.name, w.to_id, to2.name, COALESCE(to2.primary_domain, ''), w.criticality, w.label, w.hop
		FROM walk w
		JOIN organisations fo ON fo.id = w.from_id
		JOIN organisations to2 ON to2.id = w.to_id
		ORDER BY w.hop, to2.name
	`, ac.ActiveOrgID, depth)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()

	var rootName string
	_ = s.pool.QueryRow(r.Context(), `SELECT name FROM organisations WHERE id = $1`, ac.ActiveOrgID).Scan(&rootName)

	nodesMap := map[string]map[string]any{
		ac.ActiveOrgID: {
			"id": ac.ActiveOrgID, "name": rootName, "tier": 0, "role": "Your Organisation",
		},
	}
	edges := []map[string]any{}
	incomingCount := map[string]int{}
	incomingFrom := map[string][]string{}

	for rows.Next() {
		var fromID, fromName, toID, toName, toDomain, crit, label string
		var hop int
		if rows.Scan(&fromID, &fromName, &toID, &toName, &toDomain, &crit, &label, &hop) != nil {
			continue
		}
		if existing, exists := nodesMap[toID]; !exists || hop < existing["tier"].(int) {
			nodesMap[toID] = map[string]any{
				"id": toID, "name": toName, "domain": toDomain, "tier": hop, "criticality": crit,
				"role": fmt.Sprintf("%dth-Party", hop+2),
			}
			if hop == 1 {
				nodesMap[toID]["role"] = "3rd-Party (Direct)"
			}
		}
		edges = append(edges, map[string]any{
			"id": fmt.Sprintf("%s->%s", fromID, toID), "source": fromID, "target": toID,
			"criticality": crit, "label": label, "hop": hop,
		})
		incomingCount[toID]++
		incomingFrom[toID] = append(incomingFrom[toID], fromName)
	}

	nodes := make([]map[string]any, 0, len(nodesMap))
	concentrationRisks := []map[string]any{}
	for id, n := range nodesMap {
		cnt := incomingCount[id]
		n["dependent_count"] = cnt
		nodes = append(nodes, n)
		if id != ac.ActiveOrgID && cnt >= 2 {
			concentrationRisks = append(concentrationRisks, map[string]any{
				"supplier_org_id": id,
				"supplier_name":   n["name"],
				"tier":            n["tier"],
				"dependent_count": cnt,
				"depended_on_by":  incomingFrom[id],
				"severity":        "critical",
			})
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"nodes":               nodes,
		"edges":               edges,
		"concentration_risks": concentrationRisks,
	})
}

// ============================================================================
// GO OUTSIDE-IN SECURITY SCANNER ENDPOINTS
// ============================================================================

func (s *Server) handleListExternalAssets(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	supplierID := r.URL.Query().Get("supplier_org_id")
	var (
		rows pgx.Rows
		err  error
	)
	if supplierID != "" {
		if !s.supplierAccess(r.Context(), ac.ActiveOrgID, supplierID, true) {
			writeError(w, http.StatusForbidden, "you can only list assets of your own organisation, your private vendor records, or suppliers you are connected to")
			return
		}
		rows, err = s.pool.Query(r.Context(), `
			SELECT a.id, a.supplier_org_id, o.name, a.asset_type, a.value, a.status, a.discovery_status, a.created_at
			FROM external_assets a
			JOIN organisations o ON o.id = a.supplier_org_id
			WHERE a.supplier_org_id = $1
			ORDER BY a.created_at DESC
		`, supplierID)
	} else {
		rows, err = s.pool.Query(r.Context(), `
			SELECT DISTINCT ON (a.id) a.id, a.supplier_org_id, o.name, a.asset_type, a.value, a.status, a.discovery_status, a.created_at
			FROM external_assets a
			JOIN organisations o ON o.id = a.supplier_org_id
			LEFT JOIN connections c ON c.supplier_org_id = a.supplier_org_id AND c.client_org_id = $1
			WHERE a.supplier_org_id = $1 OR c.id IS NOT NULL
			ORDER BY a.id, a.created_at DESC
		`, ac.ActiveOrgID)
	}
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, supID, supName, atype, val, st, disc string
		var ts time.Time
		if rows.Scan(&id, &supID, &supName, &atype, &val, &st, &disc, &ts) == nil {
			out = append(out, map[string]any{
				"id": id, "supplier_org_id": supID, "supplier_name": supName,
				"asset_type": atype, "value": val, "status": st, "discovery_status": disc, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"assets": out})
}

func (s *Server) handleAddExternalAsset(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		SupplierOrgID string `json:"supplier_org_id"`
		Value         string `json:"value"`
		ScanNow       bool   `json:"scan_now"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Value) == "" {
		writeError(w, http.StatusBadRequest, "value (domain) is required")
		return
	}
	targetOrg := req.SupplierOrgID
	if targetOrg == "" {
		targetOrg = ac.ActiveOrgID
	}
	// Assets are shared evidence about an organisation, so only the organisation
	// itself or the owner of a private vendor record may declare them.
	if !s.supplierAccess(r.Context(), ac.ActiveOrgID, targetOrg, false) {
		writeError(w, http.StatusForbidden, "you can only add assets to your own organisation or your private vendor records")
		return
	}
	if req.ScanNow && !s.checkRateLimit("scan:"+ac.ActiveOrgID, 30, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "scan limit reached; please try again later")
		return
	}
	host, _, err := scanner.ValidatePublicHost(r.Context(), req.Value)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var id string
	err = s.pool.QueryRow(r.Context(), `
		INSERT INTO external_assets (supplier_org_id, asset_type, value, status, discovery_status)
		VALUES ($1, 'domain', $2, 'active', 'verified')
		ON CONFLICT (supplier_org_id, value) DO UPDATE SET status = 'active'
		RETURNING id
	`, targetOrg, host).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	var summary *scanner.ScanSummary
	if req.ScanNow {
		if sum, err := scanner.ScanDomain(r.Context(), host); err == nil {
			sum.AssetID = id
			_ = scanner.PersistScanSummary(r.Context(), s.pool, id, sum)
			summary = sum
		}
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "domain": host, "scan": summary})
}

func (s *Server) handleScanExternalAssetNow(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	assetID := chi.URLParam(r, "id")
	if !isValidUUID(assetID) {
		writeError(w, http.StatusBadRequest, "invalid asset id")
		return
	}
	var domain, ownerOrg string
	if err := s.pool.QueryRow(r.Context(), `SELECT value, supplier_org_id FROM external_assets WHERE id = $1 AND status = 'active'`, assetID).Scan(&domain, &ownerOrg); err != nil ||
		!s.supplierAccess(r.Context(), ac.ActiveOrgID, ownerOrg, true) {
		writeError(w, http.StatusNotFound, "external asset not found")
		return
	}
	if !s.checkRateLimit("scan:"+ac.ActiveOrgID, 30, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "scan limit reached; please try again later")
		return
	}
	summary, err := scanner.ScanDomain(r.Context(), domain)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	summary.AssetID = assetID
	if err := scanner.PersistScanSummary(r.Context(), s.pool, assetID, summary); err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "scanner.asset_scanned", "external_asset", assetID, map[string]any{"domain": domain, "tls_grade": summary.TLS.Grade, "dns_grade": summary.DNSEmail.Grade})
	writeJSON(w, http.StatusOK, summary)
}

func (s *Server) handleGetConnectionScanResults(w http.ResponseWriter, r *http.Request) {
	connID := chi.URLParam(r, "id")
	var supplierID string
	if err := s.pool.QueryRow(r.Context(), `SELECT supplier_org_id FROM connections WHERE id = $1`, connID).Scan(&supplierID); err != nil {
		writeError(w, http.StatusNotFound, "connection not found")
		return
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT DISTINCT ON (a.id, r.scan_type) a.id, a.value, r.scan_type, r.grade, r.open_ports_count, r.findings_json, r.scanned_at
		FROM external_assets a
		LEFT JOIN external_scan_results r ON r.asset_id = a.id
		WHERE a.supplier_org_id = $1 AND a.status = 'active'
		ORDER BY a.id, r.scan_type, r.scanned_at DESC
	`, supplierID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var aid, val string
		var stype, grade *string
		var ports *int
		var raw []byte
		var ts *time.Time
		if rows.Scan(&aid, &val, &stype, &grade, &ports, &raw, &ts) == nil {
			var findings map[string]any
			if len(raw) > 0 {
				_ = json.Unmarshal(raw, &findings)
			}
			out = append(out, map[string]any{
				"asset_id": aid, "domain": val, "scan_type": stype, "grade": grade,
				"open_ports_count": ports, "findings": findings, "scanned_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"supplier_org_id": supplierID, "results": out})
}

// ============================================================================
// EMERGING THREATS ("FIRE ALARM")
// ============================================================================

func (s *Server) handleListThreats(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	// Strict tenant scoping: show ONLY platform-wide threats (created_by_org_id IS NULL),
	// threats created by this org, threats from a federated parent, or threats from a connected client.
	rows, err := s.pool.Query(r.Context(), `
		SELECT t.id, t.title, t.cve_ids, t.severity, t.description, t.published_at,
		       (t.created_by_org_id IS NULL) AS is_global,
		       COALESCE(po.name, 'Chainmark Security') AS publisher_name,
		       COALESCE(t.created_by_org_id = $1, FALSE) AS is_publisher,
		       COALESCE(mr.status, 'unanswered') AS my_status,
		       replies.affected, replies.investigating, replies.fixed, replies.not_affected,
		       (SELECT count(DISTINCT c.supplier_org_id) FROM connections c WHERE c.client_org_id = $1 AND c.mode IN ('network_connected','private_only')) AS total_vendors
		FROM emerging_threats t
		LEFT JOIN organisations po ON po.id = t.created_by_org_id
		LEFT JOIN emerging_threat_responses mr ON mr.threat_id = t.id AND mr.supplier_org_id = $1
		-- One reply per vendor, however many connections this client has to it.
		CROSS JOIN LATERAL (
		    SELECT count(*) FILTER (WHERE r2.status = 'affected') AS affected,
		           count(*) FILTER (WHERE r2.status = 'investigating') AS investigating,
		           count(*) FILTER (WHERE r2.status = 'fixed') AS fixed,
		           count(*) FILTER (WHERE r2.status = 'not_affected') AS not_affected
		    FROM emerging_threat_responses r2
		    WHERE r2.threat_id = t.id AND EXISTS (
		        SELECT 1 FROM connections c
		        WHERE c.supplier_org_id = r2.supplier_org_id AND c.client_org_id = $1 AND c.mode IN ('network_connected','private_only')
		    )
		) replies
		WHERE t.created_by_org_id IS NULL
		   OR t.created_by_org_id = $1
		   OR EXISTS (
		       SELECT 1 FROM connections c
		       WHERE c.client_org_id = t.created_by_org_id AND c.supplier_org_id = $1 AND c.mode = 'network_connected'
		   )
		   OR EXISTS (
		       SELECT 1 FROM federated_sub_entities f
		       WHERE f.parent_org_id = t.created_by_org_id AND f.child_org_id = $1
		   )
		ORDER BY t.published_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "failed to load emerging threats")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, title, sev, desc, publisherName, mySt string
		var cves []string
		var ts time.Time
		var isGlobal, isPublisher bool
		var affected, investigating, fixed, notAffected, tot int
		if rows.Scan(&id, &title, &cves, &sev, &desc, &ts, &isGlobal, &publisherName, &isPublisher, &mySt, &affected, &investigating, &fixed, &notAffected, &tot) == nil {
			resp := affected + investigating + fixed + notAffected
			scope := "private"
			if isGlobal {
				scope = "global"
			}
			out = append(out, map[string]any{
				"id": id, "title": title, "cve_ids": cves, "severity": sev, "description": desc,
				"published_at": ts, "is_global": isGlobal, "scope": scope, "publisher_name": publisherName,
				"is_publisher": isPublisher, "my_status": mySt, "affected_count": affected,
				"investigating_count": investigating, "fixed_count": fixed, "not_affected_count": notAffected,
				"responded_count": resp, "total_vendors": tot, "unanswered_count": max(0, tot-resp),
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"threats": out})
}

const maxPrivateThreatsPerHour = 5

func (s *Server) handlePublishThreat(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Title       string   `json:"title"`
		CVEIDs      []string `json:"cve_ids"`
		Severity    string   `json:"severity"`
		Description string   `json:"description"`
		Scope       string   `json:"scope"` // "global" (platform admin only) or "private" (connected vendors only)
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.Description) == "" {
		writeError(w, http.StatusBadRequest, "title and description are required")
		return
	}
	if req.CVEIDs == nil {
		req.CVEIDs = []string{}
	}
	if req.Severity == "" {
		req.Severity = "critical"
	}
	if req.Severity != "critical" && req.Severity != "high" && req.Severity != "medium" && req.Severity != "low" {
		writeError(w, http.StatusBadRequest, "invalid severity")
		return
	}
	scope := strings.ToLower(strings.TrimSpace(req.Scope))
	if scope == "" {
		scope = "private"
	}
	if scope != "global" && scope != "private" {
		writeError(w, http.StatusBadRequest, "scope must be global or private")
		return
	}

	var createdByOrgID any
	if scope == "global" {
		if !ac.IsPlatformAdmin {
			writeError(w, http.StatusForbidden, "only platform admins can publish global network threat advisories")
			return
		}
		createdByOrgID = nil
	} else {
		if ac.OrgRole != "owner" && ac.OrgRole != "admin" && ac.OrgRole != "analyst" {
			writeError(w, http.StatusForbidden, "only organisation admins or analysts can send custom incident checks")
			return
		}
		var recentCount int
		if err := s.pool.QueryRow(r.Context(), `
			SELECT count(*) FROM emerging_threats
			WHERE created_by_org_id = $1 AND published_at > NOW() - INTERVAL '1 hour'
		`, ac.ActiveOrgID).Scan(&recentCount); err == nil && recentCount >= maxPrivateThreatsPerHour {
			writeError(w, http.StatusTooManyRequests, "rate limit reached: maximum 5 custom incident checks per hour per organisation")
			return
		}
		createdByOrgID = ac.ActiveOrgID
	}

	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO emerging_threats (created_by_org_id, title, cve_ids, severity, description)
		VALUES ($1, $2, $3, $4, $5) RETURNING id
	`, createdByOrgID, strings.TrimSpace(req.Title), req.CVEIDs, req.Severity, strings.TrimSpace(req.Description)).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "threat.published", "emerging_threat", id, map[string]any{"title": req.Title, "severity": req.Severity, "scope": scope})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "scope": scope})
}

func (s *Server) handleGetThreatMetrics(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	threatID := chi.URLParam(r, "id")
	if !isValidUUID(threatID) {
		writeError(w, http.StatusBadRequest, "invalid threat id")
		return
	}
	var allowed bool
	if err := s.pool.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM emerging_threats
			WHERE id = $1 AND (created_by_org_id = $2 OR created_by_org_id IS NULL)
		)
	`, threatID, ac.ActiveOrgID).Scan(&allowed); err != nil || !allowed {
		writeError(w, http.StatusNotFound, "threat not found")
		return
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT DISTINCT ON (so.id) c.id, so.id, so.name, c.criticality, COALESCE(tr.status, 'unanswered'), COALESCE(tr.notes, ''), tr.updated_at
		FROM connections c
		JOIN organisations so ON so.id = c.supplier_org_id
		LEFT JOIN emerging_threat_responses tr ON tr.threat_id = $1 AND tr.supplier_org_id = so.id
		WHERE c.client_org_id = $2 AND c.mode IN ('network_connected','private_only') AND EXISTS(SELECT 1 FROM emerging_threats WHERE id=$1 AND (created_by_org_id=$2 OR created_by_org_id IS NULL))
 ORDER BY so.id,c.criticality,so.name
	`, threatID, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	vendors := []map[string]any{}
	counts := map[string]int{"not_affected": 0, "investigating": 0, "affected": 0, "fixed": 0, "unanswered": 0}
	for rows.Next() {
		var cid, sid, sname, crit, st, notes string
		var ts *time.Time
		if rows.Scan(&cid, &sid, &sname, &crit, &st, &notes, &ts) == nil {
			counts[st]++
			vendors = append(vendors, map[string]any{
				"connection_id": cid, "supplier_org_id": sid, "supplier_name": sname,
				"criticality": crit, "status": st, "notes": notes, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"counts": counts, "vendors": vendors})
}

func (s *Server) handleRespondThreat(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	threatID := chi.URLParam(r, "id")
	if !isValidUUID(threatID) {
		writeError(w, http.StatusBadRequest, "invalid threat id")
		return
	}
	var req struct {
		SupplierOrgID string `json:"supplier_org_id"` // optional: allows client to record response on private vendor
		Status        string `json:"status"`
		Notes         string `json:"notes"`
	}
	if err := decodeJSON(r, &req); err != nil || req.Status == "" {
		writeError(w, http.StatusBadRequest, "status is required")
		return
	}
	validSt := map[string]bool{"not_affected": true, "investigating": true, "affected": true, "fixed": true}
	if !validSt[req.Status] {
		writeError(w, http.StatusBadRequest, "status must be not_affected, investigating, affected, or fixed")
		return
	}
	var publisherOrgID string
	if err := s.pool.QueryRow(r.Context(), `SELECT COALESCE(created_by_org_id::text, '') FROM emerging_threats WHERE id = $1`, threatID).Scan(&publisherOrgID); err != nil {
		writeError(w, http.StatusNotFound, "threat not found")
		return
	}
	targetOrg := ac.ActiveOrgID
	if req.SupplierOrgID != "" {
		var ok bool
		_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM organisations WHERE id = $1 AND private_owner_org_id = $2)`, req.SupplierOrgID, ac.ActiveOrgID).Scan(&ok)
		if !ok {
			writeError(w, http.StatusForbidden, "cannot record threat response for that supplier")
			return
		}
		targetOrg = req.SupplierOrgID
	} else {
		// Publisher cannot respond as a supplier to its own threat
		if publisherOrgID != "" && publisherOrgID == ac.ActiveOrgID {
			writeError(w, http.StatusForbidden, "the publishing organisation cannot respond to its own threat alert")
			return
		}
		// Unrelated orgs cannot respond to another org's private threat
		if publisherOrgID != "" {
			var authorized bool
			_ = s.pool.QueryRow(r.Context(), `
				SELECT EXISTS(
					SELECT 1 FROM connections c
					WHERE c.client_org_id = $1 AND c.supplier_org_id = $2 AND c.mode = 'network_connected'
				) OR EXISTS(
					SELECT 1 FROM federated_sub_entities f
					WHERE f.parent_org_id = $1 AND f.child_org_id = $2
				)
			`, publisherOrgID, ac.ActiveOrgID).Scan(&authorized)
			if !authorized {
				writeError(w, http.StatusForbidden, "not authorized to respond to this threat")
				return
			}
		}
	}
	_, err := s.pool.Exec(r.Context(), `
		INSERT INTO emerging_threat_responses (threat_id, supplier_org_id, status, notes, updated_by, updated_at)
		VALUES ($1, $2, $3, $4, NULLIF($5, '')::uuid, NOW())
		ON CONFLICT (threat_id, supplier_org_id)
		DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = NOW()
	`, threatID, targetOrg, req.Status, req.Notes, ac.UserID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if req.Status == "affected" {
		var supplierName, threatTitle string
		_ = s.pool.QueryRow(r.Context(), `SELECT name FROM organisations WHERE id = $1`, targetOrg).Scan(&supplierName)
		_ = s.pool.QueryRow(r.Context(), `SELECT title FROM emerging_threats WHERE id = $1`, threatID).Scan(&threatTitle)
		summary := fmt.Sprintf("%s reported AFFECTED by threat: %s", supplierName, threatTitle)
		if supplierName == "" {
			summary = "Vendor reported AFFECTED by emerging threat"
		}
		// Notify every connected client organisation (not just the vendor's own org)
		cRows, cErr := s.pool.Query(r.Context(), `
			SELECT DISTINCT client_org_id FROM connections
			WHERE supplier_org_id = $1 AND mode IN ('network_connected', 'private_only')
		`, targetOrg)
		notifiedAny := false
		if cErr == nil {
			defer cRows.Close()
			for cRows.Next() {
				var clientOrgID string
				if cRows.Scan(&clientOrgID) == nil && clientOrgID != "" {
					notifiedAny = true
					_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskDispatchEvent, "critical", map[string]any{
						"org_id":     clientOrgID,
						"event_type": "threat.affected",
						"data":       map[string]any{"threat_id": threatID, "supplier_org_id": targetOrg, "supplier_name": supplierName, "threat_title": threatTitle, "summary": summary},
					})
				}
			}
		}
		if !notifiedAny {
			_ = s.dispatcher.EnqueueOrRun(r.Context(), jobs.TaskDispatchEvent, "critical", map[string]any{
				"org_id":     ac.ActiveOrgID,
				"event_type": "threat.affected",
				"data":       map[string]any{"threat_id": threatID, "supplier_org_id": targetOrg, "summary": summary},
			})
		}
	}
	s.auditLog(r, "threat.responded", "emerging_threat", threatID, map[string]string{"status": req.Status, "supplier_org_id": targetOrg})
	writeJSON(w, http.StatusOK, map[string]any{"status": req.Status})
}

// ============================================================================
// COMMUNITIES & PEER REVIEW SHARING
// ============================================================================

func (s *Server) handleListCommunities(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT c.id, c.name, c.sector, c.description,
		       (SELECT count(*) FROM community_members m WHERE m.community_id = c.id) AS member_count,
		       EXISTS(SELECT 1 FROM community_members m WHERE m.community_id = c.id AND m.org_id = $1) AS is_member,
		       (SELECT max(p.created_at) FROM community_posts p WHERE p.community_id = c.id) AS last_post_at
		FROM communities c ORDER BY c.name
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, sector, desc string
		var cnt int
		var member bool
		var lastPost *time.Time
		if rows.Scan(&id, &name, &sector, &desc, &cnt, &member, &lastPost) == nil {
			out = append(out, map[string]any{"id": id, "name": name, "sector": sector, "description": desc, "member_count": cnt, "is_member": member, "last_post_at": lastPost})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"communities": out})
}

func (s *Server) handleJoinCommunity(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid community id")
		return
	}
	_, err := s.pool.Exec(r.Context(), `INSERT INTO community_members (community_id, org_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"joined": true})
}

func (s *Server) isCommunityMember(r *http.Request, communityID, orgID string) bool {
	if !isValidUUID(communityID) {
		return false
	}
	var ok bool
	_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM community_members WHERE community_id = $1 AND org_id = $2)`, communityID, orgID).Scan(&ok)
	return ok
}

func (s *Server) handleListCommunityPosts(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	if !s.isCommunityMember(r, id, ac.ActiveOrgID) {
		writeError(w, http.StatusForbidden, "join this community to read its posts")
		return
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT p.id, o.name, COALESCE(u.full_name, 'Member'), p.title, p.body, p.created_at
		FROM community_posts p
		JOIN organisations o ON o.id = p.author_org_id
		LEFT JOIN users u ON u.id = p.author_user_id
		WHERE p.community_id = $1 ORDER BY p.created_at DESC LIMIT 30
	`, id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var pid, orgName, author, title, body string
		var ts time.Time
		if rows.Scan(&pid, &orgName, &author, &title, &body, &ts) == nil {
			out = append(out, map[string]any{"id": pid, "org_name": orgName, "author_name": author, "title": title, "body": body, "created_at": ts})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"posts": out})
}

func (s *Server) handleCreateCommunityPost(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var req struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Title) == "" || len(req.Title) > 200 || len(req.Body) > 10000 {
		writeError(w, http.StatusBadRequest, "title (1-200 characters) and body (up to 10,000) are required")
		return
	}
	if !s.isCommunityMember(r, id, ac.ActiveOrgID) {
		writeError(w, http.StatusForbidden, "join this community before posting")
		return
	}
	var pid string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO community_posts (community_id, author_org_id, author_user_id, title, body)
		VALUES ($1, $2, NULLIF($3, '')::uuid, $4, $5) RETURNING id
	`, id, ac.ActiveOrgID, ac.UserID, req.Title, req.Body).Scan(&pid)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": pid})
}

func (s *Server) handleListReviewSharingGrants(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT g.id, cm.name, so.name, oo.name, ro.name, g.owner_client_org_id, g.status, g.share_risks, g.share_notes, g.created_at
		FROM review_sharing_grants g
		JOIN communities cm ON cm.id = g.community_id
		JOIN organisations so ON so.id = g.supplier_org_id
		JOIN organisations oo ON oo.id = g.owner_client_org_id
		JOIN organisations ro ON ro.id = g.recipient_client_org_id
		WHERE g.owner_client_org_id = $1 OR g.recipient_client_org_id = $1
		ORDER BY g.created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, cname, sname, oname, rname, ownerID, st string
		var sr, sn bool
		var ts time.Time
		if rows.Scan(&id, &cname, &sname, &oname, &rname, &ownerID, &st, &sr, &sn, &ts) == nil {
			out = append(out, map[string]any{
				"id": id, "community_name": cname, "supplier_name": sname,
				"owner_org_name": oname, "recipient_org_name": rname,
				"is_owner": ownerID == ac.ActiveOrgID, "status": st,
				"share_risks": sr, "share_notes": sn, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"grants": out})
}

func (s *Server) handleRequestReviewSharing(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		CommunityID    string `json:"community_id"`
		SupplierOrgID  string `json:"supplier_org_id"`
		OwnerClientOrg string `json:"owner_client_org_id"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if !isValidUUID(req.CommunityID) || !isValidUUID(req.SupplierOrgID) || !isValidUUID(req.OwnerClientOrg) || req.OwnerClientOrg == ac.ActiveOrgID {
		writeError(w, http.StatusBadRequest, "community_id, supplier_org_id and another member's owner_client_org_id are required")
		return
	}
	// Both clients must share the community, the supplier must be a network
	// organisation, and the owner must actually have reviewed it.
	var eligible bool
	_ = s.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM community_members WHERE community_id = $1 AND org_id = $2)
		   AND EXISTS(SELECT 1 FROM community_members WHERE community_id = $1 AND org_id = $3)
		   AND EXISTS(SELECT 1 FROM organisations WHERE id = $4 AND is_private_record = FALSE)
		   AND EXISTS(SELECT 1 FROM connections WHERE client_org_id = $3 AND supplier_org_id = $4)
	`, req.CommunityID, ac.ActiveOrgID, req.OwnerClientOrg, req.SupplierOrgID).Scan(&eligible)
	if !eligible {
		writeError(w, http.StatusForbidden, "review sharing can only be requested between members of the same community about a network supplier the other member assesses")
		return
	}
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO review_sharing_grants (community_id, supplier_org_id, owner_client_org_id, recipient_client_org_id, status)
		VALUES ($1, $2, $3, $4, 'requested') RETURNING id
	`, req.CommunityID, req.SupplierOrgID, req.OwnerClientOrg, ac.ActiveOrgID).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "status": "requested"})
}

func (s *Server) handleUpdateReviewSharingGrant(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var req struct {
		Status string `json:"status"` // approved or revoked
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.Status != "approved" && req.Status != "revoked" {
		writeError(w, http.StatusBadRequest, "status must be approved or revoked")
		return
	}
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid grant id")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `UPDATE review_sharing_grants SET status = $1 WHERE id = $2 AND owner_client_org_id = $3`, req.Status, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "grant not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": req.Status})
}

// ============================================================================
// INSIGHTS CROSS-VENDOR QUERY ENGINE & EXECUTIVE REPORTING
// ============================================================================

func (s *Server) handleInsightsQuery(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		ControlCode string `json:"control_code"` // e.g. "D.1", "K.1", "F.2"
		BoolValue   *bool  `json:"bool_value"`
		Criticality string `json:"criticality"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}

	rows, err := s.pool.Query(r.Context(), `
		SELECT c.id, so.name, c.criticality, c.mode, ctrl.code, ctrl.title,
		       COALESCE(ca.value_json, '{}'::jsonb), COALESCE(a.source_layer, 'unanswered'), COALESCE(ca.ai_generated, FALSE)
		FROM connections c
		JOIN organisations so ON so.id = c.supplier_org_id
		JOIN controls ctrl ON ($2 = '' OR ctrl.code = $2)
		LEFT JOIN answer_sets a ON (
			(a.connection_id = c.id AND a.source_layer = 'client_ai_private') OR
			(c.mode='network_connected' AND a.supplier_org_id = c.supplier_org_id AND a.source_layer = 'vendor_official' AND a.product_id IS NULL)
		)
		LEFT JOIN control_answers ca ON ca.answer_set_id = a.id AND ca.control_id = ctrl.id
		WHERE c.client_org_id = $1
		  AND ($3 = '' OR c.criticality = $3)
		ORDER BY so.name, ctrl.code
		LIMIT 200
	`, ac.ActiveOrgID, req.ControlCode, req.Criticality)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()

	results := []map[string]any{}
	for rows.Next() {
		var cid, sname, crit, mode, ccode, ctitle, layer string
		var raw []byte
		var aiGen bool
		if rows.Scan(&cid, &sname, &crit, &mode, &ccode, &ctitle, &raw, &layer, &aiGen) != nil {
			continue
		}
		var val map[string]any
		_ = json.Unmarshal(raw, &val)
		if req.BoolValue != nil {
			b, ok := val["bool"].(bool)
			if !ok || b != *req.BoolValue {
				continue
			}
		}
		results = append(results, map[string]any{
			"connection_id": cid, "supplier_name": sname, "criticality": crit, "mode": mode,
			"control_code": ccode, "control_title": ctitle, "value": val, "source_layer": layer, "ai_generated": aiGen,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results, "count": len(results)})
}

func (s *Server) handleListSavedQueries(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `SELECT id, name, query_definition_json, created_at FROM saved_queries WHERE org_id = $1 ORDER BY created_at DESC`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name string
		var raw []byte
		var ts time.Time
		if rows.Scan(&id, &name, &raw, &ts) == nil {
			var q map[string]any
			_ = json.Unmarshal(raw, &q)
			out = append(out, map[string]any{"id": id, "name": name, "query": q, "created_at": ts})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"saved_queries": out})
}

func (s *Server) handleCreateSavedQuery(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name  string         `json:"name"`
		Query map[string]any `json:"query"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" {
		writeError(w, http.StatusBadRequest, "name and query are required")
		return
	}
	qb, _ := json.Marshal(req.Query)
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO saved_queries (org_id, name, query_definition_json, created_by)
		VALUES ($1, $2, $3::jsonb, NULLIF($4, '')::uuid) RETURNING id
	`, ac.ActiveOrgID, req.Name, string(qb), ac.UserID).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

// averageLiveScore is the mean current score of the vendors that have one, for a
// client without reviews. It runs whenever the workspace opens, so the vendors
// are scored a few at a time. The ID list is read in full first: a request that
// held it open while asking for more database connections could block the others.
func (s *Server) averageLiveScore(ctx context.Context, clientOrgID string) float64 {
	rows, err := s.pool.Query(ctx, `SELECT id FROM connections WHERE client_org_id = $1 LIMIT 50`, clientOrgID)
	if err != nil {
		return 0
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0
	}
	reports := make([]*scoring.ComplianceReport, len(ids))
	next := make(chan int)
	var workers sync.WaitGroup
	for range min(4, len(ids)) {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for i := range next {
				if rep, err := scoring.EvaluateConnection(ctx, s.pool, ids[i]); err == nil {
					reports[i] = rep
				}
			}
		}()
	}
	for i := range ids {
		next <- i
	}
	close(next)
	workers.Wait()

	var sum float64
	var scored int
	for _, rep := range reports {
		if rep != nil && (rep.CompliantCount > 0 || rep.NonCompliantCount > 0) {
			sum += rep.ComplianceScore
			scored++
		}
	}
	if scored == 0 {
		return 0
	}
	return sum / float64(scored)
}

func (s *Server) handleExecutiveReporting(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	ctx := r.Context()
	var totalVendors, privateVendors, networkVendors, openRisks, highRisks, openRemediations, expiringDocs, totalScans, unreviewed int
	var avgScore float64
	// One statement, so the dashboard costs one database round trip, not nine.
	if err := s.pool.QueryRow(ctx, `
		SELECT v.total, v.private, v.network, k.open, k.high,
		       (SELECT count(*) FROM remediation_requests rr JOIN connections c ON c.id = rr.connection_id
		        WHERE c.client_org_id = $1 AND rr.status IN ('open','in_progress')),
		       (SELECT count(*) FROM documents
		        WHERE owner_org_id = $1 AND expires_at IS NOT NULL AND expires_at <= CURRENT_DATE + INTERVAL '30 days'),
		       (SELECT count(*) FROM external_scan_results r
		        JOIN external_assets a ON a.id = r.asset_id
		        JOIN connections c ON c.supplier_org_id = a.supplier_org_id
		        WHERE c.client_org_id = $1),
		       (SELECT COALESCE(AVG(cr.compliance_score), 0)
		        FROM connection_reviews cr JOIN connections c ON c.id = cr.connection_id
		        WHERE c.client_org_id = $1),
		       -- An invited vendor has nothing to review until it accepts.
		       (SELECT count(*) FROM connections c
		        WHERE c.client_org_id = $1 AND c.mode IN ('private_only', 'network_connected')
		          AND NOT EXISTS (SELECT 1 FROM connection_reviews cr WHERE cr.connection_id = c.id AND cr.status <> 'in_review'))
		FROM (SELECT count(*) AS total,
		             count(*) FILTER (WHERE mode = 'private_only') AS private,
		             count(*) FILTER (WHERE mode = 'network_connected') AS network
		      FROM connections WHERE client_org_id = $1) v,
		     (SELECT count(*) AS open, count(*) FILTER (WHERE risk_score >= 15) AS high
		      FROM risks WHERE client_org_id = $1 AND status = 'open') k
	`, ac.ActiveOrgID).Scan(&totalVendors, &privateVendors, &networkVendors, &openRisks, &highRisks,
		&openRemediations, &expiringDocs, &totalScans, &avgScore, &unreviewed); err != nil {
		writeServerError(w, err, "reporting is temporarily unavailable")
		return
	}

	if avgScore == 0 && totalVendors > 0 {
		avgScore = s.averageLiveScore(ctx, ac.ActiveOrgID)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"total_vendors":        totalVendors,
		"private_vendors":      privateVendors,
		"network_vendors":      networkVendors,
		"open_risks":           openRisks,
		"critical_high_risks":  highRisks,
		"open_remediations":    openRemediations,
		"expiring_documents":   expiringDocs,
		"completed_scans":      totalScans,
		"unreviewed_vendors":   unreviewed,
		"avg_compliance_score": float64(int(avgScore*10)) / 10.0,
	})
}

// ============================================================================
// INTEGRATIONS (SLACK/TEAMS/JIRA/LINEAR), OUTBOUND WEBHOOKS & IMMUTABLE AUDIT
// ============================================================================

// handleListIntegrations never returns credentials. Chat webhook URLs are
// secrets (anyone holding one can post into the channel), so they are masked.
func (s *Server) handleListIntegrations(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT provider, config_json, enabled, updated_at, credentials_enc <> '', inbound_secret_hash IS NOT NULL
		FROM integration_connections WHERE org_id = $1
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var prov string
		var raw []byte
		var enabled, hasCreds, hasInbound bool
		var ts time.Time
		if rows.Scan(&prov, &raw, &enabled, &ts, &hasCreds, &hasInbound) == nil {
			cfg := map[string]any{}
			_ = json.Unmarshal(raw, &cfg)
			if u, ok := cfg["webhook_url"].(string); ok && u != "" {
				cfg["webhook_url"] = maskSecretURL(u)
				hasCreds = true
			}
			if (prov == "slack" || prov == "teams") && hasCreds {
				cfg["webhook_url_set"] = true
			}
			out = append(out, map[string]any{
				"provider": prov, "config": cfg, "enabled": enabled, "updated_at": ts,
				"credentials_set": hasCreds, "inbound_secret_set": hasInbound,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"integrations": out,
		"oauth_enabled": map[string]bool{
			"slack": s.cfg.SlackOAuthEnabled(),
			"jira":  s.cfg.JiraOAuthEnabled(),
		},
	})
}

// maskSecretURL keeps only the scheme and host of a secret-bearing URL.
func maskSecretURL(raw string) string {
	rest := raw
	scheme := ""
	if i := strings.Index(rest, "://"); i >= 0 {
		scheme, rest = rest[:i+3], rest[i+3:]
	}
	if i := strings.Index(rest, "/"); i >= 0 {
		rest = rest[:i]
	}
	return scheme + rest + "/…"
}

func (s *Server) handleUpsertIntegration(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "change integrations") {
		return
	}
	provider := chi.URLParam(r, "provider")
	var req struct {
		Config      map[string]any `json:"config"`
		Credentials string         `json:"credentials"` // encrypted via AES-256-GCM before storage
		Enabled     bool           `json:"enabled"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if provider != "slack" && provider != "teams" && provider != "jira" && provider != "linear" {
		writeError(w, http.StatusBadRequest, "unsupported integration provider")
		return
	}
	if provider == "jira" {
		if email, ok := req.Config["email"].(string); ok && strings.TrimSpace(email) != "" && !isValidEmail(email) {
			writeError(w, http.StatusBadRequest, "please enter a valid Jira account email address")
			return
		}
	}
	// SSRF + HTTPS protection on Slack/Teams webhook_url and Jira base_url
	for _, urlKey := range []string{"webhook_url", "base_url"} {
		if rawURL, ok := req.Config[urlKey].(string); ok && strings.TrimSpace(rawURL) != "" {
			if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(rawURL)), "https://") {
				writeError(w, http.StatusBadRequest, urlKey+" must be an https URL")
				return
			}
			if _, _, err := scanner.ValidatePublicHost(r.Context(), rawURL); err != nil {
				writeError(w, http.StatusBadRequest, "blocked URL: integration targets must be public hosts")
				return
			}
		}
	}
	if req.Config == nil {
		req.Config = map[string]any{}
	}
	// A chat webhook URL is a credential: store it encrypted, never in config_json.
	if provider == "slack" || provider == "teams" {
		if u, ok := req.Config["webhook_url"].(string); ok && strings.TrimSpace(u) != "" {
			if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(u)), "https://") {
				writeError(w, http.StatusBadRequest, "webhook_url must be an https URL")
				return
			}
			req.Credentials = strings.TrimSpace(u)
		}
		delete(req.Config, "webhook_url")
	}
	cb, _ := json.Marshal(req.Config)
	if len(cb) > 4096 || len(req.Credentials) > 2048 {
		writeError(w, http.StatusBadRequest, "integration config is too large")
		return
	}
	enc := ""
	if req.Credentials != "" {
		enc, _ = crypto.EncryptAESGCM(s.cfg.EncryptionKey, req.Credentials)
	}
	_, err := s.pool.Exec(r.Context(), `
		INSERT INTO integration_connections (org_id, provider, config_json, credentials_enc, enabled, updated_at)
		VALUES ($1, $2, $3::jsonb, $4, $5, NOW())
		ON CONFLICT (org_id, provider)
		DO UPDATE SET config_json = EXCLUDED.config_json,
		              credentials_enc = CASE WHEN EXCLUDED.credentials_enc <> '' THEN EXCLUDED.credentials_enc ELSE integration_connections.credentials_enc END,
		              enabled = EXCLUDED.enabled, updated_at = NOW()
	`, ac.ActiveOrgID, provider, string(cb), enc, req.Enabled)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "integration.updated", "integration", provider, map[string]any{"enabled": req.Enabled})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// handleRotateJiraInboundSecret issues a new per-organisation secret for the
// inbound Jira webhook and returns it once. Only its hash is stored.
func (s *Server) handleRotateJiraInboundSecret(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "manage the Jira webhook secret") {
		return
	}
	raw, err := crypto.RandomToken(32)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	secret := "cmjira_" + raw
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE integration_connections SET inbound_secret_hash = $1, updated_at = NOW()
		WHERE org_id = $2 AND provider = 'jira'
	`, crypto.SHA256Hex(secret), ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusBadRequest, "save the Jira integration first")
		return
	}
	s.auditLog(r, "integration.jira_inbound_secret_rotated", "integration", "jira", nil)
	writeJSON(w, http.StatusOK, map[string]any{
		"secret":      secret,
		"webhook_url": s.cfg.AppURL + "/api/v1/integrations/jira/webhook",
		"header":      "X-Chainmark-Jira-Secret",
	})
}

// handleJiraInboundWebhook syncs Jira "done" transitions back into Chainmark.
// The secret identifies one organisation, and only that organisation's
// remediations and risks can change. A remediation moves to verified only from
// submitted, the same rule the UI enforces.
func (s *Server) handleJiraInboundWebhook(w http.ResponseWriter, r *http.Request) {
	providedSecret := strings.TrimSpace(r.Header.Get("X-Chainmark-Jira-Secret"))
	if providedSecret == "" {
		// Native Jira webhooks cannot send custom headers, so the secret may
		// also arrive as ?secret=.
		providedSecret = strings.TrimSpace(r.URL.Query().Get("secret"))
	}
	if providedSecret == "" {
		writeError(w, http.StatusUnauthorized, "missing X-Chainmark-Jira-Secret header")
		return
	}
	if !s.checkRateLimit("jira-webhook:"+clientIP(r), 120, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "rate limit exceeded")
		return
	}
	var orgID string
	if err := s.pool.QueryRow(r.Context(), `
		SELECT org_id FROM integration_connections WHERE provider = 'jira' AND enabled = TRUE AND inbound_secret_hash = $1
	`, crypto.SHA256Hex(providedSecret)).Scan(&orgID); err != nil {
		writeError(w, http.StatusUnauthorized, "invalid Jira webhook secret")
		return
	}
	var payload struct {
		Issue struct {
			Key    string `json:"key"`
			Fields struct {
				Status struct {
					Name string `json:"name"`
				} `json:"status"`
			} `json:"fields"`
		} `json:"issue"`
	}
	if err := decodeJSON(r, &payload); err != nil || payload.Issue.Key == "" || len(payload.Issue.Key) > 64 {
		writeError(w, http.StatusBadRequest, "invalid Jira webhook payload")
		return
	}
	st := strings.ToLower(strings.TrimSpace(payload.Issue.Fields.Status.Name))
	var remediations, risks int64
	var affectedConnIDs []string
	if st == "done" || st == "closed" || st == "resolved" {
		if rows, err := s.pool.Query(r.Context(), `
			UPDATE remediation_requests rr SET status = 'verified', updated_at = NOW()
			FROM connections c
			WHERE rr.jira_issue_key = $1 AND rr.status IN ('submitted', 'in_progress') AND c.id = rr.connection_id AND c.client_org_id = $2
			RETURNING rr.connection_id
		`, payload.Issue.Key, orgID); err == nil {
			for rows.Next() {
				var cid string
				if rows.Scan(&cid) == nil {
					remediations++
					affectedConnIDs = append(affectedConnIDs, cid)
				}
			}
			rows.Close()
		}
		if tag, err := s.pool.Exec(r.Context(), `
			UPDATE risks SET status = 'mitigated', updated_at = NOW()
			WHERE jira_issue_key = $1 AND client_org_id = $2 AND status = 'open'
		`, payload.Issue.Key, orgID); err == nil {
			risks = tag.RowsAffected()
		}
	} else if st == "in progress" || st == "in_progress" {
		if rows, err := s.pool.Query(r.Context(), `
			UPDATE remediation_requests rr SET status = 'in_progress', updated_at = NOW()
			FROM connections c
			WHERE rr.jira_issue_key = $1 AND rr.status = 'open' AND c.id = rr.connection_id AND c.client_org_id = $2
			RETURNING rr.connection_id
		`, payload.Issue.Key, orgID); err == nil {
			for rows.Next() {
				var cid string
				if rows.Scan(&cid) == nil {
					remediations++
					affectedConnIDs = append(affectedConnIDs, cid)
				}
			}
			rows.Close()
		}
	}

	// Post discussion note + audit log when inbound Jira webhook updated records
	for _, cid := range affectedConnIDs {
		var discID string
		if err := s.pool.QueryRow(r.Context(), `SELECT id FROM discussions WHERE connection_id = $1 AND control_id IS NULL LIMIT 1`, cid).Scan(&discID); err != nil {
			_ = s.pool.QueryRow(r.Context(), `INSERT INTO discussions (connection_id) VALUES ($1) RETURNING id`, cid).Scan(&discID)
		}
		if discID != "" {
			note := fmt.Sprintf("Jira issue %s transitioned to %q — remediation status synced automatically.", payload.Issue.Key, payload.Issue.Fields.Status.Name)
			_, _ = s.pool.Exec(r.Context(), `
				INSERT INTO discussion_messages (discussion_id, sender_org_id, body)
				VALUES ($1, $2, $3)
			`, discID, orgID, note)
		}
	}
	synced := remediations > 0 || risks > 0
	if synced {
		_, _ = s.pool.Exec(r.Context(), `
			INSERT INTO audit_logs (org_id, actor_label, action, resource_type, resource_id, metadata_json)
			VALUES ($1, 'Jira Webhook', 'integration.jira_inbound_synced', 'jira_issue', $2, $3::jsonb)
		`, orgID, payload.Issue.Key, fmt.Sprintf(`{"status":%q,"remediations_updated":%d,"risks_updated":%d}`, payload.Issue.Fields.Status.Name, remediations, risks))
	}
	writeJSON(w, http.StatusOK, map[string]any{"synced": synced, "issue_key": payload.Issue.Key, "remediations_updated": remediations, "risks_updated": risks})
}

func (s *Server) handleListWebhooks(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, name, target_url, events, enabled, last_status_code, last_delivered_at, created_at
		FROM outbound_webhooks WHERE org_id = $1 ORDER BY created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, url string
		var events []string
		var enabled bool
		var code *int
		var deliv *time.Time
		var ts time.Time
		if rows.Scan(&id, &name, &url, &events, &enabled, &code, &deliv, &ts) == nil {
			out = append(out, map[string]any{
				"id": id, "name": name, "target_url": url, "events": events, "enabled": enabled,
				"last_status_code": code, "last_delivered_at": deliv, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"webhooks": out})
}

func (s *Server) handleCreateWebhook(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "create webhooks") {
		return
	}
	var req struct {
		Name      string   `json:"name"`
		TargetURL string   `json:"target_url"`
		Events    []string `json:"events"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.TargetURL) == "" {
		writeError(w, http.StatusBadRequest, "target_url is required")
		return
	}
	// SSRF protection: block localhost, 127.0.0.1, metadata IPs, and private RFC1918 ranges
	if _, _, err := scanner.ValidatePublicHost(r.Context(), req.TargetURL); err != nil {
		writeError(w, http.StatusBadRequest, "blocked target_url: webhooks must point to a valid public host")
		return
	}
	if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(req.TargetURL)), "https://") || len(req.TargetURL) > 500 || len(req.Name) > 80 || len(req.Events) > 20 {
		writeError(w, http.StatusBadRequest, "target_url must be an https URL (<=500 chars), name <=80 chars, at most 20 events")
		return
	}
	if req.Name == "" {
		req.Name = "Procurement Webhook"
	}
	if len(req.Events) == 0 {
		req.Events = []string{"vendor.approved", "vendor.rejected", "risk.opened", "cert.expired", "threat.affected"}
	}
	rawSecret, _ := crypto.RandomToken(24)
	signingSecret := "whsec_" + rawSecret
	enc, _ := crypto.EncryptAESGCM(s.cfg.EncryptionKey, signingSecret)

	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO outbound_webhooks (org_id, name, target_url, signing_secret_enc, events)
		VALUES ($1, $2, $3, $4, $5) RETURNING id
	`, ac.ActiveOrgID, req.Name, req.TargetURL, enc, req.Events).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	s.auditLog(r, "webhook.created", "outbound_webhook", id, map[string]string{"target_url": req.TargetURL})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "signing_secret": signingSecret})
}

func (s *Server) handleDeleteWebhook(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "delete webhooks") {
		return
	}
	id := chi.URLParam(r, "id")
	if !isValidUUID(id) {
		writeError(w, http.StatusBadRequest, "invalid webhook id")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `DELETE FROM outbound_webhooks WHERE id = $1 AND org_id = $2`, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "webhook not found")
		return
	}
	s.auditLog(r, "webhook.deleted", "outbound_webhook", id, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleListAuditLogs(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, actor_label, action, resource_type, resource_id, after_json, ip_address, created_at
		FROM audit_logs WHERE org_id = $1 ORDER BY created_at DESC LIMIT 100
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, actor, action, rtype, rid, ip string
		var afterRaw []byte
		var ts time.Time
		if rows.Scan(&id, &actor, &action, &rtype, &rid, &afterRaw, &ip, &ts) == nil {
			var after any
			if len(afterRaw) > 0 {
				_ = json.Unmarshal(afterRaw, &after)
			}
			out = append(out, map[string]any{
				"id": id, "actor_label": actor, "action": action, "resource_type": rtype,
				"resource_id": rid, "after": after, "ip_address": ip, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"audit_logs": out})
}

func (s *Server) handleExportAuditLogsCSV(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT created_at, actor_label, action, resource_type, resource_id, COALESCE(after_json::text, ''), ip_address
		FROM audit_logs WHERE org_id = $1 ORDER BY created_at DESC LIMIT 1000
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()

	w.Header().Set("Content-Type", "text/csv")
	w.Header().Set("Content-Disposition", `attachment; filename="chainmark-audit-trail.csv"`)
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{"timestamp_utc", "actor", "action", "resource_type", "resource_id", "details_json", "ip_address"})
	safeCSV := func(s string) string {
		if s != "" {
			switch s[0] {
			case '=', '+', '-', '@', '\t', '\r':
				return "'" + s
			}
		}
		return s
	}
	for rows.Next() {
		var ts time.Time
		var actor, action, rtype, rid, details, ip string
		if rows.Scan(&ts, &actor, &action, &rtype, &rid, &details, &ip) == nil {
			_ = cw.Write([]string{ts.UTC().Format(time.RFC3339), safeCSV(actor), safeCSV(action), safeCSV(rtype), safeCSV(rid), safeCSV(details), safeCSV(ip)})
		}
	}
	cw.Flush()
}
