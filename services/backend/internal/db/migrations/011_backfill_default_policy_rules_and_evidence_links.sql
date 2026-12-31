-- 011_backfill_default_policy_rules_and_evidence_links.sql
-- 1. Backfill baseline policy_rules for any existing default policy that currently has 0 rules.
-- 2. Add control_evidence_links table for manual (non-AI) document-to-control evidence linking.

INSERT INTO policy_rules (policy_id, control_id, is_required, threshold_json, severity)
SELECT p.id, c.id, TRUE, c.default_threshold_json, 'high'
FROM policies p
CROSS JOIN controls c
JOIN control_domains d ON d.id = c.domain_id
JOIN framework_versions fv ON fv.id = d.framework_version_id
WHERE p.is_default = TRUE
  AND fv.is_active = TRUE
  AND NOT EXISTS (SELECT 1 FROM policy_rules pr WHERE pr.policy_id = p.id)
ON CONFLICT (policy_id, control_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS control_evidence_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    control_id UUID NOT NULL REFERENCES controls(id) ON DELETE CASCADE,
    connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
    owner_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    linked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_control_evidence_links_unique
    ON control_evidence_links (document_id, control_id, COALESCE(connection_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE INDEX IF NOT EXISTS idx_control_evidence_links_conn
    ON control_evidence_links (connection_id) WHERE connection_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_control_evidence_links_owner
    ON control_evidence_links (owner_org_id) WHERE connection_id IS NULL;
