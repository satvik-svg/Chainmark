package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/scoring"
)

func (s *Server) handleGetActiveFramework(w http.ResponseWriter, r *http.Request) {
	var fwID, fwTag string
	err := s.pool.QueryRow(r.Context(), `SELECT id, version_tag FROM framework_versions WHERE is_active = TRUE LIMIT 1`).Scan(&fwID, &fwTag)
	if err != nil {
		writeError(w, http.StatusNotFound, "no active framework found")
		return
	}

	// Scoping questions
	sqRows, _ := s.pool.Query(r.Context(), `SELECT id, code, prompt, help_text FROM scoping_questions WHERE framework_version_id = $1 ORDER BY sort_order`, fwID)
	scoping := []map[string]any{}
	if sqRows != nil {
		defer sqRows.Close()
		for sqRows.Next() {
			var id, code, prompt, help string
			if sqRows.Scan(&id, &code, &prompt, &help) == nil {
				scoping = append(scoping, map[string]any{"id": id, "code": code, "prompt": prompt, "help_text": help})
			}
		}
	}

	// Domains
	dRows, _ := s.pool.Query(r.Context(), `SELECT id, code, name, description, is_addon FROM control_domains WHERE framework_version_id = $1 ORDER BY sort_order`, fwID)
	domains := []map[string]any{}
	if dRows != nil {
		defer dRows.Close()
		for dRows.Next() {
			var id, code, name, desc string
			var addon bool
			if dRows.Scan(&id, &code, &name, &desc, &addon) == nil {
				domains = append(domains, map[string]any{"id": id, "code": code, "name": name, "description": desc, "is_addon": addon})
			}
		}
	}

	// Controls
	cRows, _ := s.pool.Query(r.Context(), `
		SELECT c.id, d.code, d.name, c.code, c.title, c.question_text, c.guidance_text, c.control_type,
		       c.options_json, c.default_threshold_json, c.product_overridable, c.scoping_rule_json,
		       COALESCE(c.scanner_check_key, ''), c.framework_mappings_json
		FROM controls c
		JOIN control_domains d ON d.id = c.domain_id
		WHERE d.framework_version_id = $1
		ORDER BY d.sort_order, c.sort_order
	`, fwID)
	controls := []map[string]any{}
	if cRows != nil {
		defer cRows.Close()
		for cRows.Next() {
			var id, dc, dn, code, title, q, g, cType, scanKey string
			var optRaw, thrRaw, scpRaw, mapRaw []byte
			var prodOver bool
			if cRows.Scan(&id, &dc, &dn, &code, &title, &q, &g, &cType, &optRaw, &thrRaw, &prodOver, &scpRaw, &scanKey, &mapRaw) == nil {
				var opts, maps any
				var thr, scp any
				_ = json.Unmarshal(optRaw, &opts)
				_ = json.Unmarshal(thrRaw, &thr)
				_ = json.Unmarshal(scpRaw, &scp)
				_ = json.Unmarshal(mapRaw, &maps)
				controls = append(controls, map[string]any{
					"id": id, "domain_code": dc, "domain_name": dn, "code": code, "title": title,
					"question_text": q, "guidance_text": g, "control_type": cType,
					"options": opts, "default_threshold": thr, "product_overridable": prodOver,
					"scoping_rule": scp, "scanner_check_key": scanKey, "framework_mappings": maps,
				})
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"framework_version_id": fwID,
		"version_tag":          fwTag,
		"scoping_questions":    scoping,
		"domains":              domains,
		"controls":             controls,
	})
}

func (s *Server) handleListProducts(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	supplierOrgID := r.URL.Query().Get("supplier_org_id")
	if supplierOrgID == "" {
		supplierOrgID = ac.ActiveOrgID
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, name, description, category, hosting_regions, created_at
		FROM products WHERE supplier_org_id = $1 ORDER BY name
	`, supplierOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, desc, cat string
		var regions []string
		var ts time.Time
		if rows.Scan(&id, &name, &desc, &cat, &regions, &ts) == nil {
			out = append(out, map[string]any{
				"id": id, "name": name, "description": desc, "category": cat, "hosting_regions": regions, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"products": out})
}

func (s *Server) handleCreateProduct(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name           string   `json:"name"`
		Description    string   `json:"description"`
		Category       string   `json:"category"`
		HostingRegions []string `json:"hosting_regions"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" || len(req.Name) > 120 {
		writeError(w, http.StatusBadRequest, "product name (1-120 characters) is required")
		return
	}
	if req.Category == "" {
		req.Category = "SaaS"
	}
	if req.HostingRegions == nil {
		req.HostingRegions = []string{}
	}
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO products (supplier_org_id, name, description, category, hosting_regions)
		VALUES ($1, $2, $3, $4, $5) RETURNING id
	`, ac.ActiveOrgID, strings.TrimSpace(req.Name), req.Description, req.Category, req.HostingRegions).Scan(&id)
	if err != nil {
		writeServerError(w, err, "failed to create product")
		return
	}
	s.auditLog(r, "product.created", "product", id, req)
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": req.Name})
}

func (s *Server) handleGetOrCreateOfficialAnswerSet(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	productID := r.URL.Query().Get("product_id")

	var fwID string
	_ = s.pool.QueryRow(r.Context(), `SELECT id FROM framework_versions WHERE is_active = TRUE LIMIT 1`).Scan(&fwID)

	var asID string
	var err error
	if productID == "" {
		err = s.pool.QueryRow(r.Context(), `
			SELECT id FROM answer_sets WHERE supplier_org_id = $1 AND source_layer = 'vendor_official' AND product_id IS NULL LIMIT 1
		`, ac.ActiveOrgID).Scan(&asID)
		if err != nil {
			err = s.pool.QueryRow(r.Context(), `
				INSERT INTO answer_sets (supplier_org_id, source_layer, framework_version_id)
				VALUES ($1, 'vendor_official', $2) RETURNING id
			`, ac.ActiveOrgID, fwID).Scan(&asID)
		}
	} else {
		err = s.pool.QueryRow(r.Context(), `
			SELECT id FROM answer_sets WHERE supplier_org_id = $1 AND source_layer = 'vendor_official' AND product_id = $2 LIMIT 1
		`, ac.ActiveOrgID, productID).Scan(&asID)
		if err != nil {
			err = s.pool.QueryRow(r.Context(), `
				INSERT INTO answer_sets (supplier_org_id, product_id, source_layer, framework_version_id)
				VALUES ($1, $2, 'vendor_official', $3) RETURNING id
			`, ac.ActiveOrgID, productID, fwID).Scan(&asID)
		}
	}
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}

	scoping := map[string]bool{}
	sRows, _ := s.pool.Query(r.Context(), `
		SELECT sq.code, sa.answer_bool FROM scoping_answers sa JOIN scoping_questions sq ON sq.id = sa.scoping_question_id
		WHERE sa.answer_set_id = $1
	`, asID)
	if sRows != nil {
		defer sRows.Close()
		for sRows.Next() {
			var code string
			var b bool
			if sRows.Scan(&code, &b) == nil {
				scoping[code] = b
			}
		}
	}

	answers := map[string]any{}
	aRows, _ := s.pool.Query(r.Context(), `
		SELECT control_id, value_json, expiry_date, performed_date, notes
