-- =============================================================================
-- The "snapshots only while closing" check (migration ledger_close) ran as a
-- BEFORE trigger, i.e. before row-level security: an insert into another
-- organisation's period was refused with 55000 by the trigger instead of
-- 42501 by RLS, which hid the tenant check behind the ledger rule. As an
-- AFTER trigger it runs once RLS has accepted the row, so RLS answers first
-- and the ledger rule second; raising still aborts the insert.
-- =============================================================================

DROP TRIGGER payout_snapshots_while_closing ON public.payout_snapshots;

CREATE TRIGGER payout_snapshots_while_closing AFTER INSERT ON public.payout_snapshots
  FOR EACH ROW EXECUTE FUNCTION app.tg_snapshot_while_closing();
