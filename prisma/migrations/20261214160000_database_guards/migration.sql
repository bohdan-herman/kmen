-- =============================================================================
-- Database guards behind three application checks (security review M9).
--
-- SEC-08  The UPDATE policies of exceptions, deadline_actions and job_runs let
--         an assignee (or a job's actor) update the row, but their WITH CHECK
--         only pins org_id, so the database would let an advisor re-own a row
--         (advisor_id, assignee_id, policy_id …). Policies cannot see OLD, so a
--         trigger refuses changes to the owning columns by anyone but a
--         manager acting as kmen_user. Definer functions and the owner role
--         are not affected.
-- SEC-09  The demo lock (ADR 0019) lived only in the application. A shared
--         demo account must never become a member of a real organisation —
--         its password is published to every visitor — so memberships refuse
--         it whatever path inserts them, and the demo organisation's owner
--         cannot write invitations.
-- SEC-12  Display names had no length limit; profiles now hold 1–120
--         characters, like advisors, and the profile trigger cuts longer
--         sign-up names.
-- =============================================================================

-- SEC-08 ----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.tg_owner_columns_fixed() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  v_old  jsonb;
  v_new  jsonb;
  v_col  text;
BEGIN
  IF current_user <> 'kmen_user' OR (SELECT app.is_manager()) THEN
    RETURN new;
  END IF;
  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  FOREACH v_col IN ARRAY TG_ARGV LOOP
    IF v_old -> v_col IS DISTINCT FROM v_new -> v_col THEN
      RAISE EXCEPTION 'only a manager may change %', v_col USING errcode = '42501';
    END IF;
  END LOOP;
  RETURN new;
END
$$;

CREATE TRIGGER exceptions_owner_columns BEFORE UPDATE ON public.exceptions
  FOR EACH ROW EXECUTE FUNCTION app.tg_owner_columns_fixed(
    'org_id', 'import_id', 'insurer_id', 'period', 'kind', 'group_key', 'dedupe_key', 'line_id', 'policy_id',
    'advisor_id', 'assignee_id', 'expected_amount_minor', 'actual_amount_minor', 'amount_delta_minor', 'detail');

CREATE TRIGGER deadline_actions_owner_columns BEFORE UPDATE ON public.deadline_actions
  FOR EACH ROW EXECUTE FUNCTION app.tg_owner_columns_fixed(
    'org_id', 'kind', 'subject_key', 'policy_id', 'insurer_id', 'advisor_id', 'assignee_id');

CREATE TRIGGER job_runs_owner_columns BEFORE UPDATE ON public.job_runs
  FOR EACH ROW EXECUTE FUNCTION app.tg_owner_columns_fixed(
    'org_id', 'type', 'idempotency_key', 'actor_user_id', 'subject_id');

-- SEC-09 ----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.tg_membership_demo_lock() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = new.user_id AND p.is_demo)
     AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = new.org_id AND o.kind = 'demo') THEN
    RAISE EXCEPTION 'demo account: no membership outside the demo' USING errcode = '42501';
  END IF;
  RETURN new;
END
$$;
REVOKE ALL ON FUNCTION app.tg_membership_demo_lock() FROM PUBLIC;

CREATE TRIGGER memberships_demo_lock BEFORE INSERT OR UPDATE OF user_id, org_id ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION app.tg_membership_demo_lock();

DROP POLICY invitations_owner ON public.invitations;
CREATE POLICY invitations_owner ON public.invitations FOR ALL TO kmen_user
  USING (org_id = (SELECT app.current_org_id()) AND (SELECT app.is_owner()))
  WITH CHECK (org_id = (SELECT app.current_org_id()) AND (SELECT app.is_owner())
              AND created_by_id = (SELECT app.current_user_id())
              AND NOT EXISTS (SELECT 1 FROM public.organizations o
                              WHERE o.id = (SELECT app.current_org_id()) AND o.kind = 'demo'));

-- SEC-12 ----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.tg_create_profile() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, email, locale, created_at, updated_at)
  VALUES (new.id, left(btrim(coalesce(nullif(btrim(new.name), ''), split_part(new.email, '@', 1))), 120), new.email, 'cs', now(), now())
  ON CONFLICT (id) DO NOTHING;
  RETURN new;
END
$$;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_display_name_chk CHECK (length(btrim(display_name)) BETWEEN 1 AND 120);
