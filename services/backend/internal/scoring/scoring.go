package scoring

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"chainmark/backend/internal/scanner"
)

type LinkedDocument struct {
	LinkID      string  `json:"link_id"`
	DocumentID  string  `json:"document_id"`
	FileName    string  `json:"file_name"`
	DocCategory string  `json:"doc_category"`
	ExpiresAt   *string `json:"expires_at,omitempty"`
	Scope       string  `json:"scope"` // "vendor" or "client"
}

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
	FrameworkMappings        []string         `json:"framework_mappings"`
	LinkedDocuments          []LinkedDocument `json:"linked_documents"`
	Reason                   string           `json:"reason"`
	AnalystOverride          string         `json:"analyst_override"`
}

type ComplianceReport struct {
	ConnectionID       string              `json:"connection_id"`
	SupplierOrgID      string              `json:"supplier_org_id"`
	SupplierName       string              `json:"supplier_name"`
	ProductID          *string             `json:"product_id,omitempty"`
	ProductName        string              `json:"product_name,omitempty"`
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
		productName   string
		policyID      *string
		policyName    string
		connected     bool
	)
	err := pool.QueryRow(ctx, `
		SELECT c.mode='network_connected',c.client_org_id, c.supplier_org_id, o.name, c.product_id, COALESCE(pr.name, ''), c.policy_id,
		       COALESCE(p.name, (SELECT dp.name FROM policies dp WHERE dp.client_org_id = c.client_org_id AND dp.is_default = TRUE LIMIT 1), 'Standard Enterprise Policy')
		FROM connections c
		JOIN organisations o ON o.id = c.supplier_org_id
		LEFT JOIN products pr ON pr.id = c.product_id
		LEFT JOIN policies p ON p.id = c.policy_id
		WHERE c.id = $1
	`, connectionID).Scan(&connected, &clientOrgID, &supplierOrgID, &supplierName, &productID, &productName, &policyID, &policyName)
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
		if err != nil {
			return nil, err
		}
		defer rRows.Close()
		for rRows.Next() {
			var cid string
			var rule pRule
			if err := rRows.Scan(&cid, &rule.Required, &rule.Threshold, &rule.Severity); err != nil {
				return nil, err
			}
			policyRules[cid] = rule
		}
		if err := rRows.Err(); err != nil {
			return nil, err
		}
	}

	// Load answers with strict 2-layer precedence:
	// 1) client_ai_private (scoped strictly to this connection_id)
	// 2) vendor_official company-level (shared read-only)
	// 3) vendor_official product-level override (if productID set)
	// Note: vendor_official overrides client_ai_private when vendor has answered officially.
	answers := map[string]rawAnswer{}
	scopingMap := map[string]bool{}

	const baseAnsSQL = `
		SELECT ca.control_id, a.source_layer, ca.value_json, ca.expiry_date, ca.performed_date, ca.notes,
		       ca.ai_generated, ca.ai_confidence, ca.ai_citations_json, ca.evidence_verification_status, ca.evidence_verification_notes
		FROM control_answers ca
		JOIN answer_sets a ON a.id = ca.answer_set_id
 JOIN controls ctrl ON ctrl.id=ca.control_id AND (a.product_id IS NULL OR ctrl.product_overridable)
	`
	const baseScpSQL = `
		SELECT sq.code, sa.answer_bool
		FROM scoping_answers sa
		JOIN scoping_questions sq ON sq.id = sa.scoping_question_id
		JOIN answer_sets a ON a.id = sa.answer_set_id
	`

	loadLayer := func(where string, args ...any) error {
		rows, err := pool.Query(ctx, baseAnsSQL+where, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var cid string
			var a rawAnswer
			if err := rows.Scan(&cid, &a.SourceLayer, &a.Value, &a.ExpiryDate, &a.PerformedDate, &a.Notes, &a.AIGenerated, &a.AIConfidence, &a.AICitations, &a.EvidenceVerification, &a.EvidenceVerificationNote); err != nil {
				return err
			}
			if a.AIGenerated {
				// Older keyword mappings may contain inferred values. Only citations are reliable.
				a.Value = nil
				a.PerformedDate = nil
				a.ExpiryDate = nil
				a.AIConfidence = nil
				a.EvidenceVerification = "unverified"
				a.EvidenceVerificationNote = "Evidence suggestion requires review"
			}
			answers[cid] = a
		}
		if err := rows.Err(); err != nil {
			return err
		}
		scope, err := pool.Query(ctx, baseScpSQL+where, args...)
		if err != nil {
			return err
		}
		defer scope.Close()
		for scope.Next() {
			var code string
			var b bool
			if err := scope.Scan(&code, &b); err != nil {
				return err
			}
			scopingMap[code] = b
		}
		return scope.Err()
	}

	// Layer order: client_ai_private -> vendor_official company -> vendor_official product override
	if err := loadLayer(` WHERE a.connection_id = $1 AND a.source_layer = 'client_ai_private'`, connectionID); err != nil {
		return nil, err
	}

	if connected {
		if err := loadLayer(` WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id IS NULL`, supplierOrgID); err != nil {
			return nil, err
		}

		if productID != nil {
			if err := loadLayer(` WHERE a.supplier_org_id = $1 AND a.source_layer = 'vendor_official' AND a.product_id = $2`, supplierOrgID, *productID); err != nil {
				return nil, err
			}
		}

	}
	// Analyst overrides on this connection
	overrides := map[string]string{}
	ovRows, err := pool.Query(ctx, `SELECT control_id, override_status FROM control_reviews WHERE connection_id = $1`, connectionID)
	if err != nil {
		return nil, err
	}
	defer ovRows.Close()
	for ovRows.Next() {
		var cid, ov string
		if err := ovRows.Scan(&cid, &ov); err != nil {
			return nil, err
		}
		if ov != "none" {
			overrides[cid] = ov
		}
	}
	if err := ovRows.Err(); err != nil {
		return nil, err
	}
	scanSignals, scanDetails, err := scanner.LatestSignalsForSupplier(ctx, pool, supplierOrgID)
	if err != nil {
		return nil, err
	}

	// Load manually linked evidence documents (client connection links + vendor-owned links if network_connected)
	linkedByControl := map[string][]LinkedDocument{}
	if lRows, lErr := pool.Query(ctx, `
		SELECT cel.id, cel.control_id, cel.document_id, d.file_name, d.doc_category, d.expires_at,
		       CASE WHEN cel.connection_id IS NULL THEN 'vendor' ELSE 'client' END AS scope
		FROM control_evidence_links cel
		JOIN documents d ON d.id = cel.document_id
		WHERE d.malware_scan_status = 'clean'
		  AND (cel.connection_id = $1 OR ($3 AND cel.connection_id IS NULL AND cel.owner_org_id = $2))
		ORDER BY cel.created_at DESC
	`, connectionID, supplierOrgID, connected); lErr == nil {
		defer lRows.Close()
		for lRows.Next() {
			var linkID, ctrlID, docID, fileName, cat, scope string
			var exp *time.Time
			if lRows.Scan(&linkID, &ctrlID, &docID, &fileName, &cat, &exp, &scope) == nil {
				ld := LinkedDocument{
					LinkID: linkID, DocumentID: docID, FileName: fileName, DocCategory: cat, Scope: scope,
				}
				if exp != nil {
					s := exp.Format("2006-01-02")
					ld.ExpiresAt = &s
				}
				linkedByControl[ctrlID] = append(linkedByControl[ctrlID], ld)
			}
		}
	}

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
		ProductID:     productID,
		ProductName:   productName,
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
			return nil, err
		}

		threshold := map[string]any{}
		if err := json.Unmarshal(defThreshRaw, &threshold); err != nil {
			return nil, err
		}
		scopeRule := map[string]any{}
		if err := json.Unmarshal(scopeRaw, &scopeRule); err != nil {
			return nil, err
		}
		var mappings []string
		if err := json.Unmarshal(mapRaw, &mappings); err != nil {
			return nil, err
		}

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
			LinkedDocuments:    linkedByControl[cid],
			AICitations:        []any{},
			Value:              map[string]any{},
			AnalystOverride:    "none",
		}
		if ev.LinkedDocuments == nil {
			ev.LinkedDocuments = []LinkedDocument{}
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
		if ans.AIGenerated {
			ev.Status = "NotScored"
			ev.Reason = "Evidence suggestion requires analyst review"
		} else if !hasAns {
			ev.Status = "NotScored"
			ev.Reason = "No answer submitted yet"
		} else {
			status, reason := evaluateTypedControl(cType, ans, threshold)
			ev.Status = status
			ev.Reason = reason
		}

		// 4. Live Scanner Contradiction Cross-Check
		if scannerKey != nil && *scannerKey != "" {
			if scanOK, scanned := scanSignals[*scannerKey]; scanned && ev.Status == "Compliant" && !scanOK {
				ev.ContradictionDetected = true
				ev.ContradictionDetail = scanDetails[*scannerKey]
				ev.Status = "NotCompliant"
				ev.Reason = "Contradiction: live outside-in scan disproved self-reported answer"
				report.ContradictionCount++
			}
		}

		// 5. Analyst Override
		if ov, hasOv := overrides[cid]; hasOv && ev.AnswerSource != "vendor_official" {
			ev.AnalystOverride = ov
			switch ov {
			case "compliant":
				ev.Status = "Compliant"
				ev.Reason = "Overridden to Compliant by security analyst"
			case "not_compliant":
				ev.Status = "NotCompliant"
				ev.Reason = "Overridden to Not Compliant by security analyst"
			case "out_of_scope":
				ev.Status = "OutOfScope"
				ev.Reason = "Marked Out of Scope by security analyst"
			}
		}

		// Re-check live scanner contradiction when analyst marks a control Compliant
		if scannerKey != nil && *scannerKey != "" && !ev.ContradictionDetected {
			if scanOK, scanned := scanSignals[*scannerKey]; scanned && ev.Status == "Compliant" && !scanOK {
				ev.ContradictionDetected = true
				ev.ContradictionDetail = scanDetails[*scannerKey]
				report.ContradictionCount++
			}
		}

		// 6. Tally counts
		switch ev.Status {
		case "Compliant":
			report.CompliantCount++
			if required {
				totalScored++
				domainTotal[domCode]++
				domainPass[domCode]++
			}
		case "NotCompliant":
			report.NonCompliantCount++
			if required {
				totalScored++
				domainTotal[domCode]++
			}
		case "OutOfScope":
			report.OutOfScopeCount++
		default:
			report.NotScoredCount++
			if required {
				totalScored++
				domainTotal[domCode]++
			}
		}

		report.Controls = append(report.Controls, ev)
	}

	if err := cRows.Err(); err != nil {
		return nil, err
	}
	if totalScored > 0 {
		passed := 0
		for _, p := range domainPass {
			passed += p
		}
		report.ComplianceScore = float64(int((float64(passed)/float64(totalScored))*1000)) / 10.0
	}
	for dom, tot := range domainTotal {
		if tot > 0 {
			report.DomainScores[dom] = float64(int((float64(domainPass[dom])/float64(tot))*1000)) / 10.0
		}
	}

	return report, nil
}

func calendarUTC(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

func evaluateTypedControl(cType string, ans rawAnswer, threshold map[string]any) (string, string) {
	return evaluateTypedControlAt(cType, ans, threshold, time.Now().UTC())
}

func evaluateTypedControlAt(cType string, ans rawAnswer, threshold map[string]any, now time.Time) (string, string) {
	todayUTC := calendarUTC(now.UTC())
	switch cType {
	case "yes_compliant":
		b, ok := ans.Value["bool"].(bool)
		if !ok {
			return "NotScored", "Missing boolean answer"
		}
		if b {
			return "Compliant", "Meets requirement (Yes)"
		}
		return "NotCompliant", "Control requires Yes"

	case "no_compliant":
		b, ok := ans.Value["bool"].(bool)
		if !ok {
			return "NotScored", "Missing boolean answer"
		}
		if !b {
			return "Compliant", "Meets requirement (No)"
		}
		return "NotCompliant", "Control requires No (negative-risk check)"

	case "yes_with_expiry_date":
		b, ok := ans.Value["bool"].(bool)
		if !ok || !b {
			return "NotCompliant", "Certificate/control not held"
		}
		if ans.ExpiryDate == nil {
			return "NotCompliant", "Missing certificate expiry date"
		}
		if calendarUTC(*ans.ExpiryDate).Before(todayUTC) {
			return "NotCompliant", fmt.Sprintf("Certificate expired on %s", ans.ExpiryDate.Format("2006-01-02"))
		}
		return "Compliant", fmt.Sprintf("Valid until %s", ans.ExpiryDate.Format("2006-01-02"))

	case "yes_with_past_date":
		b, ok := ans.Value["bool"].(bool)
		if !ok || !b {
			return "NotCompliant", "Activity not performed"
		}
		if ans.PerformedDate == nil {
			return "NotCompliant", "Missing last-performed date"
		}
		maxDays := 365.0
		if v, ok := threshold["max_days"].(float64); ok && v > 0 {
			maxDays = v
		}
		ageDays := todayUTC.Sub(calendarUTC(*ans.PerformedDate)).Hours() / 24
		if ageDays < 0 {
			return "NotCompliant", "Activity date is in the future"
		}
		if ageDays > maxDays {
			return "NotCompliant", fmt.Sprintf("Last performed %.0f days ago (policy max %.0f days)", ageDays, maxDays)
		}
		return "Compliant", fmt.Sprintf("Performed on %s (within %.0f-day policy)", ans.PerformedDate.Format("2006-01-02"), maxDays)

	case "at_least":
		num, ok := ans.Value["number"].(float64)
		if !ok {
			return "NotScored", "Missing numeric answer"
		}
		minVal := 0.0
		if v, ok := threshold["min_value"].(float64); ok {
			minVal = v
		}
		if num >= minVal {
			return "Compliant", fmt.Sprintf("%.1f meets minimum %.1f", num, minVal)
		}
		return "NotCompliant", fmt.Sprintf("%.1f is below minimum threshold %.1f", num, minVal)

	case "at_max":
		num, ok := ans.Value["number"].(float64)
		if !ok {
			return "NotScored", "Missing numeric answer"
		}
		maxVal := 24.0
		if v, ok := threshold["max_value"].(float64); ok {
			maxVal = v
		}
		if num <= maxVal {
			return "Compliant", fmt.Sprintf("%.1f within maximum threshold %.1f", num, maxVal)
		}
		return "NotCompliant", fmt.Sprintf("%.1f exceeds maximum policy limit %.1f", num, maxVal)

	case "multiselect_at_max":
		rawList, ok := ans.Value["selected"].([]any)
		if !ok {
			return "NotScored", "No selections provided"
		}
		maxItems := 3
		if v, ok := threshold["max_items"].(float64); ok && v > 0 {
			maxItems = int(v)
		}
		if len(rawList) <= maxItems {
			return "Compliant", fmt.Sprintf("%d region(s) within policy max %d", len(rawList), maxItems)
		}
		return "NotCompliant", fmt.Sprintf("%d region(s) exceeds policy max %d", len(rawList), maxItems)
	}
	return "NotScored", "Unsupported control type"
}
