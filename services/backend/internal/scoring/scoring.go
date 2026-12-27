package scoring

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"chainmark/backend/internal/scanner"
)

type ControlEvaluation struct {
	ControlID                string         `json:"control_id"`
	DomainCode               string         `json:"domain_code"`
	DomainName               string         `json:"domain_name"`
	Code                     string         `json:"code"`
	Title                    string         `json:"title"`
	QuestionText             string         `json:"question_text"`
	ControlType              string         `json:"control_type"`
	ProductOverridable       bool           `json:"product_overridable"`
	Required                 bool           `json:"required"`
	Severity                 string         `json:"severity"`
	Status                   string         `json:"status"` // Compliant, NotCompliant, OutOfScope, NotScored
	AnswerSource             string         `json:"answer_source"`
	Value                    map[string]any `json:"value"`
	ExpiryDate               *string        `json:"expiry_date,omitempty"`
	PerformedDate            *string        `json:"performed_date,omitempty"`
	Notes                    string         `json:"notes"`
	AIGenerated              bool           `json:"ai_generated"`
	AIConfidence             *float64       `json:"ai_confidence,omitempty"`
	AICitations              []any          `json:"ai_citations"`
	EvidenceVerification     string         `json:"evidence_verification_status"`
	EvidenceVerificationNote string         `json:"evidence_verification_notes"`
	ContradictionDetected    bool           `json:"contradiction_detected"`
	ContradictionDetail      string         `json:"contradiction_detail,omitempty"`
	FrameworkMappings        []string       `json:"framework_mappings"`
	Reason                   string         `json:"reason"`
	AnalystOverride          string         `json:"analyst_override"`
}

type ComplianceReport struct {
	ConnectionID       string              `json:"connection_id"`
	SupplierOrgID      string              `json:"supplier_org_id"`
	SupplierName       string              `json:"supplier_name"`
	PolicyID           *string             `json:"policy_id,omitempty"`
	PolicyName         string              `json:"policy_name"`
	ComplianceScore    float64             `json:"compliance_score"`
	CompliantCount     int                 `json:"compliant_count"`
	NonCompliantCount  int                 `json:"non_compliant_count"`
	OutOfScopeCount    int                 `json:"out_of_scope_count"`
	NotScoredCount     int                 `json:"not_scored_count"`
	ContradictionCount int                 `json:"contradiction_count"`
	DomainScores       map[string]float64  `json:"domain_scores"`
	Controls           []ControlEvaluation `json:"controls"`
}

type rawAnswer struct {
	SourceLayer              string
	Value                    map[string]any
	ExpiryDate               *time.Time
	PerformedDate            *time.Time
	Notes                    string
	AIGenerated              bool
	AIConfidence             *float64
	AICitations              []any
	EvidenceVerification     string
	EvidenceVerificationNote string
}

func EvaluateConnection(ctx context.Context, pool *pgxpool.Pool, connectionID string) (*ComplianceReport, error) {
	var (
		clientOrgID   string
		supplierOrgID string
		supplierName  string
		productID     *string
		policyID      *string
		policyName    string
	)
	err := pool.QueryRow(ctx, `
		SELECT c.client_org_id, c.supplier_org_id, o.name, c.product_id, c.policy_id, COALESCE(p.name, 'Default Standard Policy')
		FROM connections c
		JOIN organisations o ON o.id = c.supplier_org_id
		LEFT JOIN policies p ON p.id = c.policy_id
		WHERE c.id = $1
	`, connectionID).Scan(&clientOrgID, &supplierOrgID, &supplierName, &productID, &policyID, &policyName)
	if err != nil {
		return nil, err
	}

	// Load policy rules (if policy assigned)
	type pRule struct {
		Required  bool
		Threshold map[string]any
		Severity  string
	}
	policyRules := map[string]pRule{}
	if policyID != nil {
		rRows, err := pool.Query(ctx, `SELECT control_id, is_required, threshold_json, severity FROM policy_rules WHERE policy_id = $1`, *policyID)
		if err == nil {
			defer rRows.Close()
			for rRows.Next() {
				var cid, sev string
				var req bool
				var raw []byte
				if rRows.Scan(&cid, &req, &raw, &sev) == nil {
					t := map[string]any{}
					_ = json.Unmarshal(raw, &t)
					policyRules[cid] = pRule{Required: req, Threshold: t, Severity: sev}
				}
			}
		}
	}

	// Load answers with strict 2-layer precedence:
	// 1) client_ai_private (scoped strictly to this connection_id)
	// 2) vendor_official company-level (shared read-only)
	// 3) vendor_official product-level override (if productID set)
	// Note: vendor_official overrides client_ai_private when vendor has answered officially.
	answers := map[string]rawAnswer{}
	scopingMap := map[string]bool{}

	loadLayer := func(query string, args ...any) {
		rows, err := pool.Query(ctx, query, args...)
		if err != nil {
			return
		}
		defer rows.Close()
		for rows.Next() {
			var cid, layer, notes, evStatus, evNotes string
			var valRaw, citRaw []byte
			var expDate, perfDate *time.Time
			var aiGen bool
			var aiConf *float64
			if err := rows.Scan(&cid, &layer, &valRaw, &expDate, &perfDate, &notes, &aiGen, &aiConf, &citRaw, &evStatus, &evNotes); err != nil {
				continue
			}
			val := map[string]any{}
			_ = json.Unmarshal(valRaw, &val)
			var cits []any
			_ = json.Unmarshal(citRaw, &cits)
			answers[cid] = rawAnswer{
				SourceLayer:              layer,
				Value:                    val,
				ExpiryDate:               expDate,
				PerformedDate:            perfDate,
				Notes:                    notes,
				AIGenerated:              aiGen,
				AIConfidence:             aiConf,
				AICitations:              cits,
				EvidenceVerification:     evStatus,
				EvidenceVerificationNote: evNotes,
			}
		}
	}

	loadScoping := func(query string, args ...any) {
		rows, err := pool.Query(ctx, query, args...)
		if err != nil {
			return
		}
		defer rows.Close()
		for rows.Next() {
			var code string
			var b bool
			if rows.Scan(&code, &b) == nil {
				scopingMap[code] = b
			}
		}
	}

	const baseAnsSQL = `
		SELECT ca.control_id, a.source_layer, ca.value_json, ca.expiry_date, ca.performed_date, ca.notes,
		       ca.ai_generated, ca.ai_confidence, ca.ai_citations_json, ca.evidence_verification_status, ca.evidence_verification_notes
		FROM control_answers ca
		JOIN answer_sets a ON a.id = ca.answer_set_id
	`
	const baseScpSQL = `
		SELECT sq.code, sa.answer_bool
		FROM scoping_answers sa
		JOIN scoping_questions sq ON sq.id = sa.scoping_question_id
		JOIN answer_sets a ON a.id = sa.answer_set_id
	`

	// Layer order: client_ai_private -> vendor_official company -> vendor_official product override
	loadLayer(baseAnsSQL+` WHERE a.connection_id = $1 AND a.source_layer = 'client_ai_private'`, connectionID)
	loadScoping(baseScpSQL+` WHERE a.connection_id = $1 AND a.source_layer = 'client_ai_private'`, connectionID)

	loadLayer(baseAnsSQL+` WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id IS NULL`, supplierOrgID)
	loadScoping(baseScpSQL+` WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id IS NULL`, supplierOrgID)

	if productID != nil {
		loadLayer(baseAnsSQL+` WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id = $2`, supplierOrgID, *productID)
		loadScoping(baseScpSQL+` WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id = $2`, supplierOrgID, *productID)
	}

	// Analyst overrides on this connection
	overrides := map[string]string{}
	ovRows, err := pool.Query(ctx, `SELECT control_id, override_status FROM control_reviews WHERE connection_id = $1`, connectionID)
	if err == nil {
		defer ovRows.Close()
		for ovRows.Next() {
			var cid, ov string
			if ovRows.Scan(&cid, &ov) == nil && ov != "none" {
				overrides[cid] = ov
			}
		}
	}

	// Live Go outside-in scanner signals for contradiction detection
	scanSignals, scanDetails := scanner.LatestSignalsForSupplier(ctx, pool, supplierOrgID)

	// Load all active framework controls
	cRows, err := pool.Query(ctx, `
		SELECT c.id, d.code, d.name, c.code, c.title, c.question_text, c.control_type,
		       c.default_threshold_json, c.product_overridable, c.scoping_rule_json,
		       c.scanner_check_key, c.framework_mappings_json
		FROM controls c
		JOIN control_domains d ON d.id = c.domain_id
		JOIN framework_versions fv ON fv.id = d.framework_version_id
		WHERE fv.is_active = TRUE
		ORDER BY d.sort_order, c.sort_order
	`)
	if err != nil {
		return nil, err
	}
	defer cRows.Close()

	report := &ComplianceReport{
		ConnectionID:  connectionID,
		SupplierOrgID: supplierOrgID,
		SupplierName:  supplierName,
		PolicyID:      policyID,
		PolicyName:    policyName,
		DomainScores:  map[string]float64{},
		Controls:      []ControlEvaluation{},
	}

	domainTotal := map[string]int{}
	domainPass := map[string]int{}
	totalScored := 0

	for cRows.Next() {
		var (
			cid, domCode, domName, code, title, qText, cType string
			defThreshRaw, scopeRaw, mapRaw                   []byte
			prodOver                                         bool
			scannerKey                                       *string
		)
		if err := cRows.Scan(&cid, &domCode, &domName, &code, &title, &qText, &cType, &defThreshRaw, &prodOver, &scopeRaw, &scannerKey, &mapRaw); err != nil {
			continue
		}

		threshold := map[string]any{}
		_ = json.Unmarshal(defThreshRaw, &threshold)
		scopeRule := map[string]any{}
		_ = json.Unmarshal(scopeRaw, &scopeRule)
		var mappings []string
		_ = json.Unmarshal(mapRaw, &mappings)

		required := true
		severity := "medium"
		if pr, ok := policyRules[cid]; ok {
			required = pr.Required
			severity = pr.Severity
			for k, v := range pr.Threshold {
				threshold[k] = v
			}
		}

		ev := ControlEvaluation{
			ControlID:          cid,
			DomainCode:         domCode,
			DomainName:         domName,
			Code:               code,
			Title:              title,
			QuestionText:       qText,
			ControlType:        cType,
			ProductOverridable: prodOver,
			Required:           required,
			Severity:           severity,
			FrameworkMappings:  mappings,
			AICitations:        []any{},
			Value:              map[string]any{},
			AnalystOverride:    "none",
		}

		// 1. Check Smart Scoping
		if reqScope, ok := scopeRule["requires_scoping"].(string); ok && reqScope != "" {
			if val, answered := scopingMap[reqScope]; answered && !val {
				ev.Status = "OutOfScope"
				ev.Reason = fmt.Sprintf("Excluded by scoping question %s = No", reqScope)
				report.OutOfScopeCount++
				report.Controls = append(report.Controls, ev)
				continue
			}
		}

		// 2. Attach Answer if present
		ans, hasAns := answers[cid]
		if hasAns {
			ev.AnswerSource = ans.SourceLayer
			ev.Value = ans.Value
			ev.Notes = ans.Notes
			ev.AIGenerated = ans.AIGenerated
			ev.AIConfidence = ans.AIConfidence
			if ans.AICitations != nil {
				ev.AICitations = ans.AICitations
			}
			ev.EvidenceVerification = ans.EvidenceVerification
			ev.EvidenceVerificationNote = ans.EvidenceVerificationNote
			if ans.ExpiryDate != nil {
				s := ans.ExpiryDate.Format("2006-01-02")
				ev.ExpiryDate = &s
			}
			if ans.PerformedDate != nil {
				s := ans.PerformedDate.Format("2006-01-02")
				ev.PerformedDate = &s
			}
		}

		// 3. Evaluate 7 typed control formats
		if !hasAns {
			ev.Status = "NotScored"
			ev.Reason = "No answer submitted yet"
		} else {
			status, reason := evaluateTypedControl(cType, ans, threshold)
			ev.Status = status
			ev.Reason = reason
		}

		// 4. Live Scanner Contradiction Cross-Check
