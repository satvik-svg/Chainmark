package server

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
)

// handleGetPublicTrustProfile serves a read-only, no-login Trust Profile for
// vendors whose directory visibility is 'listed' or 'unlisted'. Never exposes
// private documents, client lists, or internal notes.
func (s *Server) handleGetPublicTrustProfile(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimSpace(chi.URLParam(r, "slug"))
	if key == "" {
		writeError(w, http.StatusBadRequest, "profile identifier is required")
		return
	}

	var (
		orgID, name, slug, domain, industry, tcURL          string
		visibility, description, category, country, sizeBand, regions string
	)
	err := s.pool.QueryRow(r.Context(), `
		SELECT o.id, o.name, o.slug, COALESCE(o.primary_domain, ''), COALESCE(o.industry, ''),
		       COALESCE(o.trust_centre_url, ''), l.visibility,
		       COALESCE(l.description, ''), COALESCE(l.category, ''), COALESCE(l.country, ''),
		       COALESCE(l.size_band, ''), COALESCE(l.regions, '')
		FROM organisations o
		JOIN directory_listings l ON l.supplier_id = o.id
		WHERE o.is_private_record = FALSE
		  AND l.visibility IN ('listed', 'unlisted')
		  AND (o.slug = $1 OR o.id::text = $1)
		LIMIT 1
	`, key).Scan(
		&orgID, &name, &slug, &domain, &industry, &tcURL,
		&visibility, &description, &category, &country, &sizeBand, &regions,
	)
	if err != nil {
		writeError(w, http.StatusNotFound, "public trust profile not found")
		return
	}

	// Products
	products := []map[string]any{}
	if pRows, err := s.pool.Query(r.Context(), `
		SELECT id, name, category, COALESCE(description, ''), hosting_regions
		FROM products WHERE supplier_org_id = $1 ORDER BY created_at ASC
	`, orgID); err == nil {
		defer pRows.Close()
		for pRows.Next() {
			var pid, pname, pcat, pdesc string
			var pregs []string
			if pRows.Scan(&pid, &pname, &pcat, &pdesc, &pregs) == nil {
				products = append(products, map[string]any{
					"id": pid, "name": pname, "category": pcat,
					"description": pdesc, "hosting_regions": pregs,
				})
			}
		}
	}

	// Load vendor official scoping answers so public coverage counts match Security profile (in-scope controls only).
	scoping := map[string]bool{}
	if sRows, err := s.pool.Query(r.Context(), `
		SELECT sq.code, sa.answer_bool
		FROM scoping_answers sa
		JOIN scoping_questions sq ON sq.id = sa.scoping_question_id
		JOIN answer_sets a ON a.id = sa.answer_set_id
		WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id IS NULL
	`, orgID); err == nil {
		for sRows.Next() {
			var code string
			var val bool
			if sRows.Scan(&code, &val) == nil {
				scoping[code] = val
			}
		}
		sRows.Close()
	}

	isInScope := func(ruleRaw []byte) bool {
		if len(ruleRaw) == 0 {
			return true
		}
		var rule struct {
			RequiresScoping string `json:"requires_scoping"`
		}
		if json.Unmarshal(ruleRaw, &rule) == nil && rule.RequiresScoping != "" {
			if val, ok := scoping[rule.RequiresScoping]; ok && !val {
				return false
			}
		}
		return true
	}

	// High-level control highlights from official company profile (never raw notes)
	var totalControls, answeredControls int
	if cRows, err := s.pool.Query(r.Context(), `
		SELECT c.scoping_rule_json
		FROM controls c
		JOIN control_domains d ON d.id = c.domain_id
		JOIN framework_versions fv ON fv.id = d.framework_version_id
		WHERE fv.is_active = TRUE
	`); err == nil {
		for cRows.Next() {
			var ruleRaw []byte
			if cRows.Scan(&ruleRaw) == nil && isInScope(ruleRaw) {
				totalControls++
			}
		}
		cRows.Close()
	}

	highlights := []map[string]any{}
	if aRows, err := s.pool.Query(r.Context(), `
		SELECT c.code, c.title, c.scoping_rule_json, ca.value_json, ca.expiry_date
		FROM control_answers ca
		JOIN answer_sets a ON a.id = ca.answer_set_id
		JOIN controls c ON c.id = ca.control_id
		WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id IS NULL
		ORDER BY c.code
	`, orgID); err == nil {
		defer aRows.Close()
		for aRows.Next() {
			var code, title string
			var ruleRaw, rawVal []byte
			var exp any
			if aRows.Scan(&code, &title, &ruleRaw, &rawVal, &exp) == nil {
				if !isInScope(ruleRaw) {
					continue
				}
				answeredControls++
				var v map[string]any
				if json.Unmarshal(rawVal, &v) == nil {
					if b, ok := v["bool"].(bool); ok && b && (strings.HasPrefix(code, "B.") || code == "D.1" || code == "F.1" || code == "A.1") {
						highlights = append(highlights, map[string]any{
							"code": code, "title": title, "status": "attested",
						})
					}
				}
			}
		}
	}

	// Latest outside-in TLS / headers grade if available
	var latestGrade string
	_ = s.pool.QueryRow(r.Context(), `
		SELECT COALESCE(r.tls_grade, '')
		FROM external_scan_results r
		JOIN external_assets a ON a.id = r.asset_id
		WHERE a.supplier_org_id = $1
		ORDER BY r.scanned_at DESC
		LIMIT 1
	`, orgID).Scan(&latestGrade)

	writeJSON(w, http.StatusOK, map[string]any{
		"organisation": map[string]any{
			"id":               orgID,
			"name":             name,
			"slug":             slug,
			"primary_domain":   domain,
			"industry":         industry,
			"trust_centre_url": tcURL,
			"visibility":       visibility,
			"description":      description,
			"category":         category,
			"country":          country,
			"size_band":        sizeBand,
			"regions":          regions,
		},
		"products": products,
		"summary": map[string]any{
			"answered_controls": answeredControls,
			"total_controls":    totalControls,
			"latest_tls_grade":  latestGrade,
			"highlights":        highlights,
		},
	})
}
