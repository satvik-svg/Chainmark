-- 009_doc_bytes_and_org_mfa.sql
-- 1. Store original uploaded document bytes so downloads return the exact uploaded PDF/file.
-- 2. Persist organisation-level mfa_required setting.

ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS file_bytes BYTEA;

ALTER TABLE organisations
    ADD COLUMN IF NOT EXISTS mfa_required BOOLEAN NOT NULL DEFAULT FALSE;
