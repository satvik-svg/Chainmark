package server

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/jobs"
	"chainmark/backend/internal/scanner"
)

// ============================================================================
// SUPPLY CHAIN 4TH/NTH-PARTY GRAPH & CONCENTRATION RISK ANALYTICS
// ============================================================================

func (s *Server) handleListOwnCriticalSuppliers(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT e.id, e.supplier_org_id, o.name, COALESCE(o.primary_domain, ''), e.service_description, e.criticality, e.created_at
		FROM critical_supplier_edges e
		JOIN organisations o ON o.id = e.supplier_org_id
		WHERE e.org_id = $1
		ORDER BY e.created_at DESC
	`, ac.ActiveOrgID)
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
		if ok {
			ownerOrg = req.OrgID
		}
	}
	if req.Criticality == "" {
		req.Criticality = "high"
	}

	supplierID := req.SupplierOrgID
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
			SELECT client_org_id AS from_id, supplier_org_id AS to_id, criticality, 'Direct Vendor'::text AS label
			FROM connections
			WHERE mode IN ('private_only', 'network_connected', 'network_invited')
			UNION
			SELECT org_id AS from_id, supplier_org_id AS to_id, criticality, COALESCE(NULLIF(service_description, ''), 'Critical Sub-Supplier') AS label
			FROM critical_supplier_edges
		),
		walk(from_id, to_id, criticality, label, hop, path) AS (
			SELECT e.from_id, e.to_id, e.criticality, e.label, 1, ARRAY[e.from_id, e.to_id]
			FROM all_edges e
			WHERE e.from_id = $1
			UNION ALL
			SELECT e.from_id, e.to_id, e.criticality, e.label, w.hop + 1, w.path || e.to_id
			FROM all_edges e
			JOIN walk w ON e.from_id = w.to_id
			WHERE w.hop < $2 AND NOT (e.to_id = ANY(w.path))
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
	if supplierID == "" {
		supplierID = ac.ActiveOrgID
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, asset_type, value, status, discovery_status, created_at
		FROM external_assets WHERE supplier_org_id = $1 ORDER BY created_at DESC
	`, supplierID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, atype, val, st, disc string
		var ts time.Time
		if rows.Scan(&id, &atype, &val, &st, &disc, &ts) == nil {
			out = append(out, map[string]any{"id": id, "asset_type": atype, "value": val, "status": st, "discovery_status": disc, "created_at": ts})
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
	assetID := chi.URLParam(r, "id")
	var domain string
	if err := s.pool.QueryRow(r.Context(), `SELECT value FROM external_assets WHERE id = $1`, assetID).Scan(&domain); err != nil {
		writeError(w, http.StatusNotFound, "external asset not found")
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
		       COALESCE(t.created_by_org_id::text, '') = $1 AS is_publisher,
		       COALESCE(mr.status, 'unanswered') AS my_status,
