-- 004_security_hardening.sql
-- Security hardening that ships with the December 2026 audit fixes.
-- Every statement is idempotent so the file can be re-applied safely.

BEGIN;

-- 1. Merge requests remember which organisation asked for them, so approval
--    authority and the set of connections that move can be decided server-side.
--    Legacy rows keep requesting_org_id NULL and can only be rejected.
ALTER TABLE merge_requests ADD COLUMN IF NOT EXISTS requesting_org_id UUID REFERENCES organisations(id) ON DELETE CASCADE;
ALTER TABLE merge_requests ADD COLUMN IF NOT EXISTS moved_connections INT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_merge_requests_requesting ON merge_requests(requesting_org_id);

-- 2. MFA: a new TOTP secret stays pending until a code proves the user holds it,
--    and the last accepted time step blocks replay of an observed code.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending_secret_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NOT NULL DEFAULT 0;

-- 3. API keys carry an explicit role. Existing keys take their creator's current
--    role (owner maps to admin); keys whose creator is gone become viewer keys.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS role TEXT;
UPDATE api_keys k
SET role = COALESCE((
    SELECT CASE m.role WHEN 'owner' THEN 'admin' ELSE m.role END
    FROM org_memberships m
    WHERE m.org_id = k.org_id AND m.user_id = k.created_by
), 'viewer')
WHERE k.role IS NULL;
ALTER TABLE api_keys ALTER COLUMN role SET DEFAULT 'analyst';
ALTER TABLE api_keys ALTER COLUMN role SET NOT NULL;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'api_keys_role_check') THEN
        ALTER TABLE api_keys ADD CONSTRAINT api_keys_role_check CHECK (role IN ('admin', 'analyst', 'viewer'));
    END IF;
END $$;

-- 4. Inbound Jira webhooks authenticate with a per-organisation secret.
--    Only its SHA-256 hash is stored; the raw value is shown once when generated.
ALTER TABLE integration_connections ADD COLUMN IF NOT EXISTS inbound_secret_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_inbound_secret
    ON integration_connections(inbound_secret_hash) WHERE inbound_secret_hash IS NOT NULL;

-- 5. Single-use, expiring tokens for password reset and email verification.
CREATE TABLE IF NOT EXISTS user_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('password_reset', 'email_verify')),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_tokens_user ON user_tokens(user_id, purpose);

-- 6. Scheduled outside-in scans look up each asset's most recent result.
CREATE INDEX IF NOT EXISTS idx_scan_results_asset_time ON external_scan_results(asset_id, scanned_at DESC);

-- 7. Invite budget and cooldown checks count recent invites per client.
CREATE INDEX IF NOT EXISTS idx_connections_client_invited ON connections(client_org_id, invited_at) WHERE invite_email IS NOT NULL;

-- 8. Before this release, logging in to an MFA-enabled account without a code still
--    created a session (mfa_verified = FALSE) that worked everywhere. Revoke those.
DELETE FROM sessions s
USING users u
WHERE s.user_id = u.id AND u.mfa_enabled = TRUE AND s.mfa_verified = FALSE;

COMMIT;
