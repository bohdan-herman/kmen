-- =============================================================================
-- M7: the nightly demo, sandboxes and the Cron maintenance
-- (ADR 0011, ADR 0019).
--
-- 1. Maintenance discovery acts as the organisation's *current* owner (the
--    earliest owner membership), not as whoever created the organisation:
--    the creator may have left, and RLS would then refuse every write.
-- 2. Discarded statement files are purged from R2 once; `purged_at` marks
--    them so the daily discovery does not list them again.
-- 3. New read-only discovery: organisations with expired invitations, which
--    of a list of organisation ids still exist (orphaned R2 prefixes), and
--    the job health numbers of the daily self-check. All return ids or
--    counts only and are executable by the login role alone.
-- 4. `app.demo_reset()` replaces the shared demo organisation with an empty
--    one owned by the demo manager. It is the only function that deletes an
--    organisation of kind `demo` (RLS refuses that to every user, T-DEMO-01),
--    and it refuses to turn an account that belongs to a real organisation
--    into a demo account, so a bug in the caller cannot capture a customer.
-- =============================================================================

-- 1. Current owner ------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.org_owner(p_org uuid) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT m.user_id
  FROM public.memberships m
  WHERE m.org_id = p_org AND m.role = 'owner'
  ORDER BY m.created_at, m.id
  LIMIT 1
$$;

-- Internal: only the definer functions below call it.
REVOKE ALL ON FUNCTION app.org_owner(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.maintenance_orgs_needing_rollover(p_as_of date)
  RETURNS TABLE (org_id uuid, owner_user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT o.id, w.user_id
  FROM public.organizations o
  CROSS JOIN LATERAL (SELECT app.org_owner(o.id) AS user_id) w
  WHERE w.user_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.policies p
                WHERE p.org_id = o.id
                  AND p.status = 'active'
                  AND p.term_kind <> 'fixed'
                  AND p.end_date IS NULL
                  AND p.current_period_end < p_as_of)
$$;

CREATE OR REPLACE FUNCTION app.maintenance_expired_sandboxes(p_as_of timestamptz)
  RETURNS TABLE (org_id uuid, owner_user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT o.id, w.user_id
  FROM public.organizations o
  CROSS JOIN LATERAL (SELECT app.org_owner(o.id) AS user_id) w
  WHERE o.kind = 'sandbox' AND o.expires_at < p_as_of AND w.user_id IS NOT NULL
  ORDER BY o.expires_at
  LIMIT 100
$$;

-- 2. Discarded files are purged once ------------------------------------------

ALTER TABLE public.statement_files ADD COLUMN purged_at timestamptz;

CREATE OR REPLACE FUNCTION app.maintenance_discarded_files(p_older_than interval)
  RETURNS TABLE (org_id uuid, file_id uuid, r2_key text, owner_user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT f.org_id, f.id, f.r2_key, w.user_id
  FROM public.statement_files f
  CROSS JOIN LATERAL (SELECT app.org_owner(f.org_id) AS user_id) w
  WHERE f.status = 'discarded'
    AND f.purged_at IS NULL
    AND f.updated_at < now() - p_older_than
    AND w.user_id IS NOT NULL
  ORDER BY f.updated_at
  LIMIT 500
$$;

-- 3. New discovery ------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.maintenance_expired_invitations(p_as_of timestamptz)
  RETURNS TABLE (org_id uuid, owner_user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT x.org_id, app.org_owner(x.org_id)
  FROM (SELECT DISTINCT i.org_id
        FROM public.invitations i
        WHERE i.accepted_at IS NULL AND i.expires_at < p_as_of
        LIMIT 500) x
  WHERE app.org_owner(x.org_id) IS NOT NULL
$$;

-- Which of these organisation ids still exist (R2 prefixes of deleted
-- organisations are removed by the nightly sweep).
CREATE OR REPLACE FUNCTION app.maintenance_existing_orgs(p_ids uuid[])
  RETURNS TABLE (org_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT o.id FROM public.organizations o WHERE o.id = ANY (p_ids)
$$;

-- The daily self-check (architecture §12): counts only.
CREATE OR REPLACE FUNCTION app.maintenance_job_health(p_since timestamptz)
  RETURNS TABLE (dead_jobs bigint, stuck_jobs bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT count(*) FILTER (WHERE j.status = 'dead' AND j.finished_at >= p_since),
         count(*) FILTER (WHERE j.status IN ('queued', 'running')
                            AND coalesce(j.heartbeat_at, j.created_at) < now() - interval '1 hour')
  FROM public.job_runs j
$$;

REVOKE ALL ON FUNCTION
  app.maintenance_expired_invitations(timestamptz),
  app.maintenance_existing_orgs(uuid[]),
  app.maintenance_job_health(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.maintenance_expired_invitations(timestamptz),
  app.maintenance_existing_orgs(uuid[]),
  app.maintenance_job_health(timestamptz) TO kmen_app;

-- 4. The shared demo ----------------------------------------------------------

CREATE OR REPLACE FUNCTION app.demo_reset(
  p_manager uuid,
  p_advisor uuid,
  p_org_name text,
  p_house_name text,
  p_advisor_name text
) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_org   uuid;
  v_house uuid;
  v_adv   uuid;
BEGIN
  -- Two Cron deliveries must not build two demos.
  PERFORM pg_advisory_xact_lock(hashtext('kmen.demo_reset'));

  IF p_manager IS NULL OR p_advisor IS NULL OR p_manager = p_advisor
     OR (SELECT count(*) FROM public.profiles p WHERE p.id IN (p_manager, p_advisor)) <> 2 THEN
    RAISE EXCEPTION 'demo reset: unknown accounts' USING errcode = '22023';
  END IF;
  -- An account becomes a demo account only if it belongs to no real
  -- organisation. Accounts that already are demo accounts are not checked:
  -- the app refuses them new organisations, and a leftover membership must
  -- not stop the reset.
  IF EXISTS (SELECT 1
             FROM public.memberships m
             JOIN public.organizations o ON o.id = m.org_id
             JOIN public.profiles p ON p.id = m.user_id
             WHERE m.user_id IN (p_manager, p_advisor) AND o.kind <> 'demo' AND NOT p.is_demo) THEN
    RAISE EXCEPTION 'demo reset: account belongs to a real organisation' USING errcode = '42501';
  END IF;
  IF length(btrim(coalesce(p_org_name, ''))) NOT BETWEEN 2 AND 120
     OR length(btrim(coalesce(p_house_name, ''))) NOT BETWEEN 1 AND 120
     OR length(btrim(coalesce(p_advisor_name, ''))) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'demo reset: invalid names' USING errcode = '22023';
  END IF;

  -- Everything of the old demo goes by cascade (closed periods and
  -- append-only rows allow it once the organisation row is gone).
  DELETE FROM public.organizations o WHERE o.kind = 'demo';

  UPDATE public.profiles SET is_demo = true, updated_at = now()
  WHERE id IN (p_manager, p_advisor) AND NOT is_demo;

  INSERT INTO public.organizations (id, name, kind, created_by_id, created_at, updated_at)
  VALUES (uuidv7(), btrim(p_org_name), 'demo', p_manager, now(), now())
  RETURNING id INTO v_org;

  INSERT INTO public.advisors (id, org_id, display_name, is_house, created_at, updated_at)
  VALUES (uuidv7(), v_org, btrim(p_house_name), true, now(), now())
  RETURNING id INTO v_house;
  INSERT INTO public.advisors (id, org_id, display_name, is_house, created_at, updated_at)
  VALUES (uuidv7(), v_org, btrim(p_advisor_name), false, now(), now())
  RETURNING id INTO v_adv;

  INSERT INTO public.memberships (id, org_id, user_id, role, advisor_id, created_at, updated_at)
  VALUES (uuidv7(), v_org, p_manager, 'owner', v_house, now(), now()),
         (uuidv7(), v_org, p_advisor, 'advisor', v_adv, now(), now());

  INSERT INTO public.periods (id, org_id, month, status, created_at, updated_at)
  VALUES (uuidv7(), v_org, date_trunc('month', now() AT TIME ZONE 'Europe/Prague')::date, 'open', now(), now());

  INSERT INTO public.audit_events (id, org_id, actor_id, action, subject_type, subject_id, request_id, detail, created_at)
  VALUES (uuidv7(), v_org, p_manager, 'demo.reset', 'organization', v_org,
          nullif(current_setting('app.request_id', true), ''), '{}'::jsonb, now());

  RETURN v_org;
END
$$;

REVOKE ALL ON FUNCTION app.demo_reset(uuid, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.demo_reset(uuid, uuid, text, text, text) TO kmen_app;
