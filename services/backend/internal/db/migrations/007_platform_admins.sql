-- 007_platform_admins.sql
-- Adds DB-backed platform admin flag so platform operators can manage global advisories,
-- verify organisations, inspect platform audit logs, and add/revoke other platform admins.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_users_platform_admin
    ON users (id)
    WHERE is_platform_admin = TRUE;
