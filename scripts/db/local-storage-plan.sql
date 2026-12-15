-- Local and CI databases only: raises the storage plan the import guard reads
-- (app.storage_plan_bytes(), migration 20261215090000_storage_quotas) to 50 GiB.
-- Repeated e2e runs leave far more lines in a local database than a deployed
-- one holds; the guard itself is tested inside a rolled-back transaction
-- (tests/integration/quotas.test.ts). Deployed environments keep the
-- migration's 1 GiB, the Neon Free plan. Run again after a migration that
-- redefines the function.
CREATE OR REPLACE FUNCTION app.storage_plan_bytes() RETURNS bigint
  LANGUAGE sql STABLE
  SET search_path = ''
AS $$ SELECT 53687091200::bigint $$;
