-- Allow clients to target specific connected vendors when sending a threat alert.
-- NULL means all connected vendors; a non-empty array restricts visibility and metrics to those supplier_org_ids.
ALTER TABLE emerging_threats
  ADD COLUMN IF NOT EXISTS target_supplier_ids UUID[];
