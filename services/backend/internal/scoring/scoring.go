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
