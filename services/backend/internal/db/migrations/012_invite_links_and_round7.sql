-- 012_invite_links_and_round7.sql
-- 1. Shareable signed invite links for inviting vendors and teammates without email.
-- 2. Hide QA test records from the public directory without deleting organisations.

CREATE TABLE IF NOT EXISTS invite_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE,
    purpose TEXT NOT NULL CHECK (purpose IN ('vendor_connect', 'org_member')),
    org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    target_email TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'analyst' CHECK (role IN ('owner', 'admin', 'analyst', 'viewer')),
    policy_id UUID REFERENCES policies(id) ON DELETE SET NULL,
    criticality TEXT NOT NULL DEFAULT 'medium' CHECK (criticality IN ('critical', 'high', 'medium', 'low')),
    max_uses INT NOT NULL DEFAULT 1 CHECK (max_uses >= 0),
    use_count INT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invite_links_org
    ON invite_links (org_id, created_at DESC);

-- Hide QA test orgs from public directory (non-destructive)
UPDATE directory_listings
SET visibility = 'private', updated_at = NOW()
WHERE supplier_id IN (
    SELECT id FROM organisations
    WHERE name ILIKE 'R4-API%'
       OR name ILIKE '%(delete me)%'
       OR lower(name) IN ('check', 'checkbried')
);

-- Archive/remove leftover QA test products
DELETE FROM products
WHERE name ILIKE '%(delete me)%'
   OR lower(name) IN ('check', 'checkbried');
