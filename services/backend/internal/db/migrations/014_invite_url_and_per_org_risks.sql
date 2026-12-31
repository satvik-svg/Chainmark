-- Store shareable invite URL on invite_links so active links can be copied again later.
ALTER TABLE invite_links
  ADD COLUMN IF NOT EXISTS invite_url TEXT NOT NULL DEFAULT '';

-- Renumber existing risks per workspace (1..N per client_org_id) so no org starts at a global offset.
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY client_org_id ORDER BY opened_at, id) AS rn
  FROM risks
)
UPDATE risks r
SET risk_number = ranked.rn
FROM ranked
WHERE r.id = ranked.id
  AND r.risk_number <> ranked.rn;
