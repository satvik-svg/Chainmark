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

	if productID != "" {
		var ok bool
		if !isValidUUID(productID) || s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM products WHERE id = $1 AND supplier_org_id = $2)`, productID, ac.ActiveOrgID).Scan(&ok) != nil || !ok {
			writeError(w, http.StatusNotFound, "product not found")
			return
		}
	}

	var fwID string
	if err := s.pool.QueryRow(r.Context(), `SELECT id FROM framework_versions WHERE is_active = TRUE LIMIT 1`).Scan(&fwID); err != nil {
		writeServerError(w, err, "no active framework available")
		return
	}

	var asID string
	var err error
	if productID == "" {
		err = s.pool.QueryRow(r.Context(), `
			SELECT id FROM answer_sets WHERE supplier_org_id = $1 AND source_layer = 'vendor_official' AND product_id IS NULL LIMIT 1
		`, ac.ActiveOrgID).Scan(&asID)
		if err != nil && ac.OrgRole == "viewer" {
			writeJSON(w, http.StatusOK, map[string]any{"answer_set_id": "", "product_id": "", "read_only": true, "answers": map[string]any{}, "scoping": map[string]bool{}})
			return
		}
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
		if err != nil && ac.OrgRole == "viewer" {
			writeJSON(w, http.StatusOK, map[string]any{"answer_set_id": "", "product_id": productID, "read_only": true, "answers": map[string]any{}, "scoping": map[string]bool{}})
			return
		}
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
	sRows, err := s.pool.Query(r.Context(), `
		SELECT sq.code, sa.answer_bool FROM scoping_answers sa JOIN scoping_questions sq ON sq.id = sa.scoping_question_id
		WHERE sa.answer_set_id = $1
	`, asID)
	if err != nil {
		writeServerError(w, err, "failed to load profile scoping")
		return
	}
	defer sRows.Close()
	for sRows.Next() {
		var code string
		var b bool
		if err := sRows.Scan(&code, &b); err != nil {
			writeServerError(w, err, "failed to read profile scoping")
			return
		}
		scoping[code] = b
	}
	if err := sRows.Err(); err != nil {
		writeServerError(w, err, "failed to read profile scoping")
		return
	}

	answers := map[string]any{}
	aRows, err := s.pool.Query(r.Context(), `
		SELECT control_id, value_json, expiry_date, performed_date, notes, evidence_verification_status
		FROM control_answers WHERE answer_set_id = $1
	`, asID)
	if err != nil {
		writeServerError(w, err, "failed to load profile answers")
		return
	}
	defer aRows.Close()
	for aRows.Next() {
		var cid, notes, verStatus string
		var valRaw []byte
		var exp, perf *time.Time
		if err := aRows.Scan(&cid, &valRaw, &exp, &perf, &notes, &verStatus); err != nil {
			writeServerError(w, err, "failed to read profile answers")
			return
		}
		var val map[string]any
		if err := json.Unmarshal(valRaw, &val); err != nil {
			writeServerError(w, err, "failed to decode profile answer")
			return
		}
		item := map[string]any{"value": val, "notes": notes, "evidence_verification_status": verStatus}
		if exp != nil {
			item["expiry_date"] = exp.Format("2006-01-02")
		}
		if perf != nil {
			item["performed_date"] = perf.Format("2006-01-02")
		}
		answers[cid] = item
	}
	if err := aRows.Err(); err != nil {
		writeServerError(w, err, "failed to read profile answers")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"answer_set_id": asID,
		"product_id":    productID,
		"scoping":       scoping,
		"answers":       answers,
	})
}

func (s *Server) handleSaveScopingAnswers(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	asID := chi.URLParam(r, "id")
	if !s.canEditAnswerSet(r, asID, ac.ActiveOrgID) {
		writeError(w, http.StatusForbidden, "strict 2-layer isolation: you cannot edit another organisation's official profile")
		return
	}
	var req struct {
		Answers map[string]bool `json:"answers"` // keyed by scoping_question_id or code
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeServerError(w, err, "Cannot start save")
		return
	}
	defer tx.Rollback(r.Context())
	for key, val := range req.Answers {
		var sqID string
		if err = tx.QueryRow(r.Context(), `SELECT id FROM scoping_questions WHERE id::text = $1 OR code = $1 LIMIT 1`, key).Scan(&sqID); err != nil {
			writeError(w, 400, "unknown scoping question")
			return
		}
		_, err = tx.Exec(r.Context(), `
			INSERT INTO scoping_answers (answer_set_id, scoping_question_id, answer_bool, updated_at)
			VALUES ($1, $2, $3, NOW())
			ON CONFLICT (answer_set_id, scoping_question_id) DO UPDATE SET answer_bool = EXCLUDED.answer_bool, updated_at = NOW()
		`, asID, sqID, val)
		if err != nil {
			writeServerError(w, err, "Save failed. No changes were committed.")
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		writeServerError(w, err, "Could not confirm save")
		return
	}
	s.auditLog(r, "assessment.scoping_updated", "answer_set", asID, req.Answers)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleSaveControlAnswers(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	asID := chi.URLParam(r, "id")
	if !s.canEditAnswerSet(r, asID, ac.ActiveOrgID) {
		writeError(w, http.StatusForbidden, "strict 2-layer isolation: only the owning vendor can edit its official profile")
		return
	}
	var req struct {
		Answers []struct {
			ControlID     string         `json:"control_id"`
			Value         map[string]any `json:"value"`
			// A date left out keeps the saved one. An empty date removes it.
			ExpiryDate    *string `json:"expiry_date"`
			PerformedDate *string `json:"performed_date"`
			Notes         string  `json:"notes"`
		} `json:"answers"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeServerError(w, err, "Cannot start save")
		return
	}
	defer tx.Rollback(r.Context())
	saved := 0
	for _, a := range req.Answers {
		valBytes, _ := json.Marshal(a.Value)
		var exp, perf any
		if a.ExpiryDate != nil && *a.ExpiryDate != "" {
			exp = *a.ExpiryDate
		}
		if a.PerformedDate != nil && *a.PerformedDate != "" {
			perf = *a.PerformedDate
		}
		keepExp, keepPerf := a.ExpiryDate == nil, a.PerformedDate == nil
		_, err := tx.Exec(r.Context(), `
			INSERT INTO control_answers (answer_set_id, control_id, value_json, expiry_date, performed_date, notes, updated_by, updated_at)
			VALUES ($1, $2, $3::jsonb, $4, $5, $6, NULLIF($7, '')::uuid, NOW())
			ON CONFLICT (answer_set_id, control_id)
			DO UPDATE SET value_json = EXCLUDED.value_json,
			              expiry_date = CASE WHEN $8 THEN control_answers.expiry_date ELSE EXCLUDED.expiry_date END,
			              performed_date = CASE WHEN $9 THEN control_answers.performed_date ELSE EXCLUDED.performed_date END,
			              notes = EXCLUDED.notes,
			              evidence_verification_status='unverified', ai_generated = FALSE, updated_by = EXCLUDED.updated_by, updated_at = NOW(), evidence_verification_notes='', ai_citations_json='[]', ai_confidence=NULL
 WHERE (control_answers.value_json,control_answers.expiry_date,control_answers.performed_date,control_answers.notes)
 IS DISTINCT FROM (EXCLUDED.value_json,CASE WHEN $8 THEN control_answers.expiry_date ELSE EXCLUDED.expiry_date END,CASE WHEN $9 THEN control_answers.performed_date ELSE EXCLUDED.performed_date END,EXCLUDED.notes)
  `, asID, a.ControlID, string(valBytes), exp, perf, a.Notes, ac.UserID, keepExp, keepPerf)
		if err != nil {
			writeServerError(w, err, "Unable to save answers. No changes were committed.")
			return
		}
		saved++
	}
	if err = tx.Commit(r.Context()); err != nil {
		writeServerError(w, err, "Could not confirm save")
		return
	}
	s.auditLog(r, "assessment.answers_saved", "answer_set", asID, map[string]int{"saved_count": saved})
	writeJSON(w, http.StatusOK, map[string]any{"saved_count": saved})
}

func (s *Server) canEditAnswerSet(r *http.Request, answerSetID, activeOrgID string) bool {
	var ok bool
	_ = s.pool.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM answer_sets a
			LEFT JOIN connections c ON c.id = a.connection_id
			WHERE a.id = $1 AND (
				(a.source_layer = 'vendor_official' AND a.supplier_org_id = $2) OR
				(a.source_layer = 'client_ai_private' AND c.client_org_id = $2)
			)
		)
	`, answerSetID, activeOrgID).Scan(&ok)
	return ok
}

func (s *Server) handleGetConnectionCompliance(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	var allowed bool
	_ = s.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND (client_org_id = $2 OR (supplier_org_id = $2 AND mode = 'network_connected')))
	`, connID, ac.ActiveOrgID).Scan(&allowed)
	if !allowed {
		writeError(w, http.StatusForbidden, "connection access denied")
		return
	}
	report, err := scoring.EvaluateConnection(r.Context(), s.pool, connID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusOK, report)
}

func (s *Server) handleListPolicies(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT p.id, p.name, p.description, p.is_default, p.created_at,
		       (SELECT count(*) FROM policy_rules pr WHERE pr.policy_id = p.id) AS rule_count,
		       (SELECT count(*) FROM connections c WHERE c.policy_id = p.id) AS vendor_count,
		       COALESCE((SELECT jsonb_agg(jsonb_build_object('control_id', pr.control_id, 'is_required', pr.is_required,
		                                                     'threshold', pr.threshold_json, 'severity', pr.severity))
		                 FROM policy_rules pr WHERE pr.policy_id = p.id), '[]'::jsonb) AS rules
		FROM policies p WHERE p.client_org_id = $1 ORDER BY p.is_default DESC, p.created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, desc string
		var def bool
		var ts time.Time
		var rc, vc int
		var rules json.RawMessage
		if rows.Scan(&id, &name, &desc, &def, &ts, &rc, &vc, &rules) == nil {
			out = append(out, map[string]any{
				"id": id, "name": name, "description": desc, "is_default": def,
				"rule_count": rc, "vendor_count": vc, "rules": rules, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"policies": out})
}

func (s *Server) handleCreatePolicy(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		IsDefault   bool   `json:"is_default"`
		Rules       []struct {
			ControlID  string         `json:"control_id"`
			IsRequired bool           `json:"is_required"`
			Threshold  map[string]any `json:"threshold"`
			Severity   string         `json:"severity"`
		} `json:"rules"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Name) == "" || len(req.Name) > 120 {
		writeError(w, http.StatusBadRequest, "policy name (1-120 characters) is required")
		return
	}
	for _, rl := range req.Rules {
		if errMsg := validatePolicyThreshold(rl.Threshold); errMsg != "" {
			writeError(w, http.StatusBadRequest, errMsg)
			return
		}
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeServerError(w, err, "Cannot start save")
		return
	}
	defer tx.Rollback(r.Context())
	var id string
	err = tx.QueryRow(r.Context(), `
		INSERT INTO policies (client_org_id, name, description, is_default)
		VALUES ($1, $2, $3, $4) RETURNING id
	`, ac.ActiveOrgID, strings.TrimSpace(req.Name), req.Description, req.IsDefault).Scan(&id)
	if err != nil {
		writeServerError(w, err, "failed to create policy")
		return
	}
	for _, rl := range req.Rules {
		if rl.Severity == "" {
			rl.Severity = "medium"
		}
		tb, _ := json.Marshal(rl.Threshold)
		_, err = tx.Exec(r.Context(), `
			INSERT INTO policy_rules (policy_id, control_id, is_required, threshold_json, severity)
			VALUES ($1, $2, $3, $4::jsonb, $5) ON CONFLICT (policy_id, control_id)
			DO UPDATE SET is_required = EXCLUDED.is_required, threshold_json = EXCLUDED.threshold_json, severity = EXCLUDED.severity
		`, id, rl.ControlID, rl.IsRequired, string(tb), rl.Severity)
		if err != nil {
			writeServerError(w, err, "Save failed. No changes were committed.")
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		writeServerError(w, err, "Could not confirm save")
		return
	}
	s.auditLog(r, "policy.created", "policy", id, map[string]any{"name": req.Name, "rules": len(req.Rules)})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": req.Name})
}

func (s *Server) handleUpdatePolicy(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	id := chi.URLParam(r, "id")
	var req struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		Rules       []struct {
			ControlID  string         `json:"control_id"`
			IsRequired bool           `json:"is_required"`
			Threshold  map[string]any `json:"threshold"`
			Severity   string         `json:"severity"`
		} `json:"rules"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	for _, rl := range req.Rules {
		if errMsg := validatePolicyThreshold(rl.Threshold); errMsg != "" {
			writeError(w, http.StatusBadRequest, errMsg)
			return
		}
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeServerError(w, err, "Cannot start save")
		return
	}
	defer tx.Rollback(r.Context())
	tag, err := tx.Exec(r.Context(), `
		UPDATE policies SET name = COALESCE(NULLIF($1, ''), name), description = $2, updated_at = NOW()
		WHERE id = $3 AND client_org_id = $4
	`, req.Name, req.Description, id, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "Save failed. No changes were committed.")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "policy not found")
		return
	}
	for _, rl := range req.Rules {
		if rl.Severity == "" {
			rl.Severity = "medium"
		}
		tb, _ := json.Marshal(rl.Threshold)
		_, err = tx.Exec(r.Context(), `
			INSERT INTO policy_rules (policy_id, control_id, is_required, threshold_json, severity)
			VALUES ($1, $2, $3, $4::jsonb, $5) ON CONFLICT (policy_id, control_id)
			DO UPDATE SET is_required = EXCLUDED.is_required, threshold_json = EXCLUDED.threshold_json, severity = EXCLUDED.severity
		`, id, rl.ControlID, rl.IsRequired, string(tb), rl.Severity)
		if err != nil {
			writeServerError(w, err, "Save failed. No changes were committed.")
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		writeServerError(w, err, "Could not confirm save")
		return
	}
	s.auditLog(r, "policy.updated", "policy", id, map[string]any{"rules": len(req.Rules)})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListCustomQuestions(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT id, title, question_text, control_type, required, created_at
		FROM custom_questions WHERE client_org_id = $1 ORDER BY created_at DESC
	`, ac.ActiveOrgID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, title, qt, ct string
		var req bool
		var ts time.Time
		if rows.Scan(&id, &title, &qt, &ct, &req, &ts) == nil {
			out = append(out, map[string]any{"id": id, "title": title, "question_text": qt, "control_type": ct, "required": req, "created_at": ts})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"custom_questions": out})
}

func (s *Server) handleCreateCustomQuestion(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	var req struct {
		Title        string `json:"title"`
		QuestionText string `json:"question_text"`
		ControlType  string `json:"control_type"`
		Required     bool   `json:"required"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Title) == "" {
		writeError(w, http.StatusBadRequest, "title and question_text are required")
		return
	}
	if req.ControlType == "" {
		req.ControlType = "yes_compliant"
	}
	var id string
	err := s.pool.QueryRow(r.Context(), `
		INSERT INTO custom_questions (client_org_id, title, question_text, control_type, required)
		VALUES ($1, $2, $3, $4, $5) RETURNING id
	`, ac.ActiveOrgID, req.Title, req.QuestionText, req.ControlType, req.Required).Scan(&id)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

func (s *Server) handleListCustomAnswers(w http.ResponseWriter, r *http.Request) {
	connID := chi.URLParam(r, "id")
	rows, err := s.pool.Query(r.Context(), `
		SELECT cq.id, cq.title, cq.question_text, cq.control_type, COALESCE(ca.value_json, '{}'::jsonb), COALESCE(ca.notes, '')
		FROM custom_questions cq
		JOIN connections c ON c.client_org_id = cq.client_org_id AND c.id = $1
		LEFT JOIN custom_question_answers ca ON ca.connection_id = c.id AND ca.custom_question_id = cq.id
		ORDER BY cq.created_at
	`, connID)
	if err != nil {
		writeServerError(w, err, "request failed; please try again")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, title, qt, ct, notes string
		var raw []byte
		if rows.Scan(&id, &title, &qt, &ct, &raw, &notes) == nil {
			var v map[string]any
			_ = json.Unmarshal(raw, &v)
			out = append(out, map[string]any{"custom_question_id": id, "title": title, "question_text": qt, "control_type": ct, "value": v, "notes": notes})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"custom_answers": out})
}

func (s *Server) handleSaveCustomAnswers(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	connID := chi.URLParam(r, "id")
	if !isValidUUID(connID) {
		writeError(w, http.StatusBadRequest, "invalid connection id")
		return
	}
	var allowed bool
	_ = s.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM connections WHERE id = $1 AND (client_org_id = $2 OR supplier_org_id = $2))`, connID, ac.ActiveOrgID).Scan(&allowed)
	if !allowed {
		writeError(w, http.StatusNotFound, "connection not found")
		return
	}
	var req struct {
		Answers []struct {
			CustomQuestionID string         `json:"custom_question_id"`
			Value            map[string]any `json:"value"`
			Notes            string         `json:"notes"`
		} `json:"answers"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if len(req.Answers) > 200 {
		writeError(w, http.StatusBadRequest, "at most 200 answers per request")
		return
	}
	saved, skipped := 0, 0
	for _, a := range req.Answers {
		if !isValidUUID(a.CustomQuestionID) || len(a.Notes) > 5000 {
			skipped++
			continue
		}
		vb, _ := json.Marshal(a.Value)
		// Only questions that the connection's own client defined can be answered.
		tag, err := s.pool.Exec(r.Context(), `
			INSERT INTO custom_question_answers (connection_id, custom_question_id, value_json, notes, answered_by, updated_at)
			SELECT c.id, q.id, $3::jsonb, $4, NULLIF($5, '')::uuid, NOW()
			FROM connections c JOIN custom_questions q ON q.client_org_id = c.client_org_id
			WHERE c.id = $1 AND q.id = $2
			ON CONFLICT (connection_id, custom_question_id)
			DO UPDATE SET value_json = EXCLUDED.value_json, notes = EXCLUDED.notes, updated_at = NOW()
		`, connID, a.CustomQuestionID, string(vb), a.Notes, ac.UserID)
		if err != nil || tag.RowsAffected() == 0 {
			skipped++
			continue
		}
		saved++
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": skipped == 0, "saved": saved, "skipped": skipped})
}

func validatePolicyThreshold(t map[string]any) string {
	if t == nil {
		return ""
	}
	if v, ok := t["min_value"].(float64); ok && (v < 0 || v > 10000) {
		return "policy min_value must be between 0 and 10000"
	}
	if v, ok := t["max_value"].(float64); ok && (v <= 0 || v > 3650) {
		return "policy max_value must be between 1 and 3650"
	}
	if v, ok := t["max_days"].(float64); ok && (v <= 0 || v > 3650) {
		return "policy max_days must be between 1 and 3650"
	}
	if v, ok := t["max_items"].(float64); ok && (v < 1 || v > 50) {
		return "policy max_items must be between 1 and 50"
	}
	return ""
}
