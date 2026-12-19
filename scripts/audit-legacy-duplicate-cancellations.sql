-- Read-only reconciliation of historical duplicate-movement sweeps.
-- PostgreSQL records NOW() at transaction start. Match the row audit entries
-- with the sweep summary, then compare the observed count with that summary.
WITH sweeps AS (
  SELECT id, created_at, metadata ->> 'duplicate_movements_soft_cancelled' AS reported_count
  FROM "AuditLog"
  WHERE action = 'DATA_HYGIENE_SWEEP'
    AND metadata ->> 'mode' = 'duplicate_movements'
    AND metadata ->> 'dry_run' = 'false'
), changes AS (
  SELECT created_at, metadata ->> 'record_id' AS movement_id
  FROM "AuditLog"
  WHERE action = 'DB_TRANSACTION_UPDATE'
    AND metadata ->> 'source' = 'database_trigger'
    AND metadata #>> '{changes,is_cancelled,before}' = 'false'
    AND metadata #>> '{changes,is_cancelled,after}' = 'true'
)
SELECT s.id AS sweep_id, s.created_at, s.reported_count,
       COUNT(DISTINCT c.movement_id)::int AS matched_cancellations,
       COUNT(DISTINCT t.id) FILTER (WHERE t.is_cancelled)::int AS currently_cancelled,
       COUNT(DISTINCT t.id) FILTER (WHERE NOT t.is_cancelled)::int AS currently_active,
       COUNT(DISTINCT c.movement_id) FILTER (WHERE t.id IS NULL)::int AS missing_movements
FROM sweeps s
LEFT JOIN changes c ON c.created_at = s.created_at
LEFT JOIN "Transaction" t ON t.id = c.movement_id
GROUP BY s.id, s.created_at, s.reported_count
ORDER BY s.created_at DESC, s.id;
