-- Postgres keeps only operational data (users, daily limits, job logs, email notifications); the core lives in Relate.
-- Drops the foreign keys from operational tables to core tables, which are no longer in this database. Safe to re-run.
-- Only needed when upgrading a database that already has the core tables; a fresh Relate-core deployment needs only the operational tables.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'f'
      AND conrelid::regclass::text IN ('commitment_notifications')
      AND confrelid::regclass::text <> 'users'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;
