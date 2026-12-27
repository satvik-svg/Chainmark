-- 001_initial_schema.sql
-- Complete multi-tenant relational, graph, vector, and immutable audit schema for Chainmark
-- Target: NeonDB (PostgreSQL 16/18 + pgvector)

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- ============================================================================
-- A. IDENTITY, AUTH, MULTI-TENANCY & FEDERATED HIERARCHIES
-- ============================================================================

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    totp_secret_enc TEXT,
    email_verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organisations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    normalized_name TEXT NOT NULL,
    primary_domain TEXT,
    company_reg_number TEXT,
    industry TEXT DEFAULT 'Technology',
    org_type TEXT NOT NULL DEFAULT 'both' CHECK (org_type IN ('client', 'supplier', 'both', 'federated_parent')),
    is_verified_client BOOLEAN NOT NULL DEFAULT TRUE,
    is_private_record BOOLEAN NOT NULL DEFAULT FALSE,
    private_owner_org_id UUID REFERENCES organisations(id) ON DELETE CASCADE,
    ai_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    trust_centre_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orgs_normalized_name ON organisations(normalized_name) WHERE is_private_record = FALSE;
CREATE INDEX IF NOT EXISTS idx_orgs_primary_domain ON organisations(primary_domain) WHERE is_private_record = FALSE;
CREATE INDEX IF NOT EXISTS idx_orgs_private_owner ON organisations(private_owner_org_id) WHERE is_private_record = TRUE;

CREATE TABLE IF NOT EXISTS org_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'analyst' CHECK (role IN ('owner', 'admin', 'analyst', 'viewer')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(org_id, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    active_org_id UUID REFERENCES organisations(id) ON DELETE SET NULL,
    token_hash TEXT NOT NULL UNIQUE,
    mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ip_address TEXT,
    user_agent TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS federated_sub_entities (
    parent_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    child_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (parent_org_id, child_org_id),
    CHECK (parent_org_id <> child_org_id)
);

CREATE TABLE IF NOT EXISTS federated_communications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS org_sso_configs (
    org_id UUID PRIMARY KEY REFERENCES organisations(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('saml', 'oidc')),
    enforced BOOLEAN NOT NULL DEFAULT FALSE,
    default_role TEXT NOT NULL DEFAULT 'analyst' CHECK (default_role IN ('admin', 'analyst', 'viewer')),
    issuer_or_metadata TEXT NOT NULL,
    client_id TEXT,
    client_secret_enc TEXT,
    allowed_domains TEXT[] NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scopes TEXT[] NOT NULL DEFAULT '{read,write}',
    last_used_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- B. STANDARDIZED FRAMEWORK, SMART SCOPING, PRODUCTS & CUSTOM QUESTIONS
-- ============================================================================

CREATE TABLE IF NOT EXISTS framework_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version_tag TEXT NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS control_domains (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    framework_version_id UUID NOT NULL REFERENCES framework_versions(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_addon BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0,
    UNIQUE(framework_version_id, code)
);

CREATE TABLE IF NOT EXISTS scoping_questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    framework_version_id UUID NOT NULL REFERENCES framework_versions(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    prompt TEXT NOT NULL,
    help_text TEXT NOT NULL DEFAULT '',
    sort_order INT NOT NULL DEFAULT 0,
    UNIQUE(framework_version_id, code)
);

CREATE TABLE IF NOT EXISTS controls (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    domain_id UUID NOT NULL REFERENCES control_domains(id) ON DELETE CASCADE,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    question_text TEXT NOT NULL,
    guidance_text TEXT NOT NULL DEFAULT '',
    control_type TEXT NOT NULL CHECK (control_type IN (
        'yes_compliant',
        'no_compliant',
        'yes_with_expiry_date',
        'yes_with_past_date',
        'at_least',
        'at_max',
        'multiselect_at_max'
    )),
    options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    default_threshold_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    product_overridable BOOLEAN NOT NULL DEFAULT FALSE,
    scoping_rule_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    scanner_check_key TEXT,
    framework_mappings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    supplier_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'SaaS',
    hosting_regions TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- C. POLICIES, CONNECTIONS, INVITES & MERGE REQUESTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS policy_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_id UUID NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
    control_id UUID NOT NULL REFERENCES controls(id) ON DELETE CASCADE,
    is_required BOOLEAN NOT NULL DEFAULT TRUE,
    threshold_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    UNIQUE(policy_id, control_id)
);

CREATE TABLE IF NOT EXISTS connections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    supplier_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    product_id UUID REFERENCES products(id) ON DELETE SET NULL,
    mode TEXT NOT NULL DEFAULT 'private_only' CHECK (mode IN (
        'private_only',
        'network_invited',
        'network_connected',
        'declined',
        'blocked',
        'revoked'
    )),
    criticality TEXT NOT NULL DEFAULT 'medium' CHECK (criticality IN ('critical', 'high', 'medium', 'low')),
    policy_id UUID REFERENCES policies(id) ON DELETE SET NULL,
    invite_email TEXT,
    invited_at TIMESTAMPTZ,
    approved_at TIMESTAMPTZ,
    next_review_due_at TIMESTAMPTZ,
    client_notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(client_org_id, supplier_org_id, product_id)
);

-- Handle uniqueness when product_id IS NULL
CREATE UNIQUE INDEX IF NOT EXISTS idx_connections_unique_company
    ON connections(client_org_id, supplier_org_id)
    WHERE product_id IS NULL;

CREATE TABLE IF NOT EXISTS merge_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    target_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    requested_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    detection_reason TEXT NOT NULL DEFAULT 'Manual request',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (source_org_id <> target_org_id)
);

-- ============================================================================
-- D. TWO-LAYER ANSWER SETS, CONTROL ANSWERS & CUSTOM PRIVATE QUESTIONS
-- ============================================================================

CREATE TABLE IF NOT EXISTS answer_sets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    supplier_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    product_id UUID REFERENCES products(id) ON DELETE CASCADE,
    connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
    source_layer TEXT NOT NULL CHECK (source_layer IN ('vendor_official', 'client_ai_private', 'trust_centre_public')),
    framework_version_id UUID NOT NULL REFERENCES framework_versions(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Strict 2-layer integrity check: vendor_official has no connection_id; client_ai_private MUST have connection_id
    CHECK (
        (source_layer = 'vendor_official' AND connection_id IS NULL) OR
        (source_layer = 'client_ai_private' AND connection_id IS NOT NULL) OR
        (source_layer = 'trust_centre_public')
    )
);

CREATE INDEX IF NOT EXISTS idx_answer_sets_supplier ON answer_sets(supplier_org_id, source_layer);
CREATE INDEX IF NOT EXISTS idx_answer_sets_connection ON answer_sets(connection_id) WHERE connection_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS scoping_answers (
    answer_set_id UUID NOT NULL REFERENCES answer_sets(id) ON DELETE CASCADE,
    scoping_question_id UUID NOT NULL REFERENCES scoping_questions(id) ON DELETE CASCADE,
    answer_bool BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (answer_set_id, scoping_question_id)
);

CREATE TABLE IF NOT EXISTS control_answers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    answer_set_id UUID NOT NULL REFERENCES answer_sets(id) ON DELETE CASCADE,
    control_id UUID NOT NULL REFERENCES controls(id) ON DELETE CASCADE,
    value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    expiry_date DATE,
    performed_date DATE,
    notes TEXT NOT NULL DEFAULT '',
    ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
    ai_confidence DOUBLE PRECISION,
    ai_citations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    evidence_verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (
        evidence_verification_status IN ('unverified', 'verified', 'warning', 'contradiction')
    ),
    evidence_verification_notes TEXT NOT NULL DEFAULT '',
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(answer_set_id, control_id)
);

CREATE TABLE IF NOT EXISTS custom_questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    question_text TEXT NOT NULL,
    control_type TEXT NOT NULL DEFAULT 'yes_compliant' CHECK (control_type IN ('yes_compliant', 'no_compliant', 'text')),
    required BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS custom_question_answers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    custom_question_id UUID NOT NULL REFERENCES custom_questions(id) ON DELETE CASCADE,
    value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes TEXT NOT NULL DEFAULT '',
    answered_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(connection_id, custom_question_id)
);

-- ============================================================================
-- E. DOCUMENTS, PGVECTOR CHUNKS, TRUST CENTRES & AI PIPELINE
-- ============================================================================

CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_org_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/pdf',
    size_bytes BIGINT NOT NULL DEFAULT 0,
    r2_object_key TEXT,
    inline_text_content TEXT,
    sha256_hash TEXT,
    malware_scan_status TEXT NOT NULL DEFAULT 'pending' CHECK (malware_scan_status IN ('pending', 'clean', 'infected', 'failed')),
    doc_category TEXT NOT NULL DEFAULT 'other' CHECK (doc_category IN ('soc2', 'iso27001', 'pentest', 'policy', 'dpa', 'insurance', 'other')),
    expires_at DATE,
    expiry_reminder_sent_at TIMESTAMPTZ,
    uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
