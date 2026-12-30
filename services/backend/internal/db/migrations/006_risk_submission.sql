ALTER TABLE risks ADD COLUMN submission_id uuid;
CREATE UNIQUE INDEX risk_submission ON risks(client_org_id,opened_by,submission_id);
