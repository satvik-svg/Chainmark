package scoring

import (
	"context"
	"github.com/jackc/pgx/v5/pgxpool"
	"time"
)

// Discovery exposes outcomes only. Never return raw answers, documents, notes or citations.
type Match struct {
	Score, Coverage, Required, Failed, Unknown int
	Results                                    map[string]string
}

func DirectoryMatches(ctx context.Context, pool *pgxpool.Pool, suppliers []string, policy, buyer string) (map[string]*Match, error) {
	rows, err := pool.Query(ctx, `
 WITH scope AS (
 SELECT a.supplier_org_id,a.product_id,q.code,s.answer_bool FROM answer_sets a
 JOIN scoping_answers s ON s.answer_set_id=a.id JOIN scoping_questions q ON q.id=s.scoping_question_id
 WHERE a.source_layer='vendor_official' AND a.supplier_org_id::text=ANY($1::text[])
 ), targets AS (
 SELECT id supplier,NULL::uuid product FROM organisations WHERE id::text=ANY($1::text[])
 UNION ALL SELECT supplier_org_id,id FROM products WHERE supplier_org_id::text=ANY($1::text[])
 )
 SELECT coalesce(t.product,t.supplier),c.code,c.control_type,c.default_threshold_json || coalesce(r.threshold_json,'{}'),
 coalesce(r.is_required,true),x.value_json,x.expiry_date,x.performed_date,coalesce(x.evidence_verification_status,''),
 (SELECT NOT s.answer_bool FROM scope s WHERE s.supplier_org_id=t.supplier AND (s.product_id IS NULL OR s.product_id=t.product)
 AND s.code=c.scoping_rule_json->>'requires_scoping' ORDER BY s.product_id NULLS LAST LIMIT 1)
 FROM targets t CROSS JOIN controls c JOIN control_domains d ON d.id=c.domain_id
 JOIN framework_versions f ON f.id=d.framework_version_id AND f.is_active
 LEFT JOIN policies p ON p.id=nullif($2,'')::uuid AND p.client_org_id=$3
 LEFT JOIN policy_rules r ON r.policy_id=p.id AND r.control_id=c.id
 LEFT JOIN LATERAL (
 SELECT ca.* FROM answer_sets a JOIN control_answers ca ON ca.answer_set_id=a.id
 WHERE a.supplier_org_id=t.supplier AND a.source_layer='vendor_official' AND ca.control_id=c.id
 AND (a.product_id IS NULL OR (c.product_overridable AND a.product_id=t.product))
 ORDER BY a.product_id NULLS LAST,ca.updated_at DESC LIMIT 1
 ) x ON true`, suppliers, policy, buyer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*Match{}
	for rows.Next() {
		var id, code, kind string
		var required bool
		var skip *bool
		var limits map[string]any
		var a rawAnswer
		if err := rows.Scan(&id, &code, &kind, &limits, &required, &a.Value, &a.ExpiryDate, &a.PerformedDate, &a.EvidenceVerification, &skip); err != nil {
			return nil, err
		}
		if out[id] == nil {
			out[id] = &Match{Results: map[string]string{}}
		}
		m := out[id]
		if skip != nil && *skip {
			m.Results[code] = "Out of scope"
			continue
		}
		status, _ := evaluateTypedControl(kind, a, limits)
		if len(a.Value) == 0 {
			status = "NotScored"
		}
		expired := a.ExpiryDate != nil && calendarUTC(*a.ExpiryDate).Before(calendarUTC(time.Now().UTC()))
		if expired || a.EvidenceVerification == "contradiction" {
			status = "NotCompliant"
		}
		switch {
		case expired:
			m.Results[code] = "Expired"
		case status == "NotScored":
			m.Results[code] = "Unknown"
		case status == "NotCompliant":
			m.Results[code] = "Fail"
		case a.EvidenceVerification == "verified":
			m.Results[code] = "Verified"
		default:
			m.Results[code] = "Self-declared"
		}
		if !required {
			continue
		}
		m.Required++
		if a.EvidenceVerification == "verified" && !expired && status != "NotScored" {
			m.Coverage++
		}
		switch status {
		case "Compliant":
			m.Score++
		case "NotCompliant":
			m.Failed++
		default:
			m.Unknown++
		}
	}
	for _, m := range out {
		if m.Required > 0 {
			m.Score = m.Score * 100 / m.Required
			m.Coverage = m.Coverage * 100 / m.Required
		}
	}
	return out, rows.Err()
}
