-- =============================================================================
-- M6 ledger close (ADR 0010).
--
-- Closing a period is one transaction (src/features/ledger/server/close.ts):
-- the period goes open → closing, the payout snapshots are inserted, then
-- closing → closed. Two triggers make the order the only one possible:
--
-- * a closed period is final: no update of its row at all (no reopening,
--   no version games), so the period-lock trigger of the M1 domain
--   migration keeps its lines, exceptions and adjustments frozen for good;
-- * payout snapshots can only be written while their period is `closing`,
--   i.e. inside the close transaction — never added to a closed period
--   afterwards and never written for an open one.
-- =============================================================================

CREATE OR REPLACE FUNCTION app.tg_period_final() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF old.status = 'closed' THEN
    RAISE EXCEPTION 'period is closed; record an adjustment in an open period instead'
      USING errcode = '55000';
  END IF;
  RETURN new;
END
$$;

CREATE TRIGGER periods_final BEFORE UPDATE ON public.periods
  FOR EACH ROW EXECUTE FUNCTION app.tg_period_final();

CREATE OR REPLACE FUNCTION app.tg_snapshot_while_closing() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_status public.period_status;
BEGIN
  SELECT p.status INTO v_status FROM public.periods p WHERE p.id = new.period_id AND p.org_id = new.org_id;
  IF v_status IS DISTINCT FROM 'closing' THEN
    RAISE EXCEPTION 'payout snapshots are written only while their period is closing'
      USING errcode = '55000';
  END IF;
  RETURN new;
END
$$;

CREATE TRIGGER payout_snapshots_while_closing BEFORE INSERT ON public.payout_snapshots
  FOR EACH ROW EXECUTE FUNCTION app.tg_snapshot_while_closing();

REVOKE ALL ON FUNCTION app.tg_period_final(), app.tg_snapshot_while_closing() FROM PUBLIC;

-- Adjustments are read per advisor and period on the payouts screen.
CREATE INDEX adjustments_org_id_advisor_id_period_id_idx ON public.adjustments (org_id, advisor_id, period_id);
