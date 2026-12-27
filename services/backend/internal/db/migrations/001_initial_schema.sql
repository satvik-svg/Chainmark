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
