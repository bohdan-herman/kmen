-- =============================================================================
-- Quotas sized to the database plan (security re-check SEC-25; ADR 0022).
--
-- The tenant quotas of 20261214130000 bounded the shared demo and sandboxes,
-- but a standard organisation could hold 500,000 lines and a user could create
-- five of them: 2.5 million lines, ≈ 3.4 GB at the typical size, against the
-- one Neon project (Free: 1 GB) that every tenant shares. Measured on
-- Postgres 18 with the table's own indexes (docs/perf/baseline.md): a typical
-- statement line costs ≈ 1,360 B, the largest one the chunk schema accepts
-- ≈ 4,360 B.
--
-- 1. Standard organisation: 1,000 live files, 200 MiB, 50,000 lines
--    (≈ 68 MB typical, ≈ 218 MB worst case). R2 holds the bytes; the lines
--    are what costs database storage.
-- 2. Per user: at most 3 standard organisations created and still existing,
--    and at most 100,000 live lines across all of them (≈ 136 MB typical,
--    ≈ 436 MB worst case) — the line total is what bounds one account.
-- 3. A global guard, because sign-ups are unbounded: a new import in any
--    organisation but the shared demo (bounded by its own quota and rebuilt
--    nightly) is refused while the database plus the import's worst case
--    (4,400 B per declared line) would pass 80 % of the plan. The daily
--    self-check still alarms at 70 %. Refusals are 54000 'quota exceeded: …'
--    (QUOTA_EXCEEDED), like every other quota.
--
-- The plan size is app.storage_plan_bytes(): owned by the migration role, so
-- no runtime role can change it. Local and CI databases replace it after
-- migrating (scripts/db/local-storage-plan.sql), because repeated e2e runs
-- accumulate far more than a deployed database holds.
-- =============================================================================

CREATE OR REPLACE FUNCTION app.storage_plan_bytes() RETURNS bigint
  LANGUAGE sql STABLE
  SET search_path = ''
AS $$ SELECT 1073741824::bigint $$;

CREATE OR REPLACE FUNCTION app.org_quota(p_kind public.org_kind,
  OUT max_files integer, OUT max_bytes bigint, OUT max_lines bigint)
  LANGUAGE sql IMMUTABLE
  SET search_path = ''
AS $$
  SELECT CASE p_kind WHEN 'standard' THEN 1000 WHEN 'demo' THEN 200 ELSE 100 END,
         CASE p_kind WHEN 'standard' THEN 209715200 WHEN 'demo' THEN 52428800 ELSE 26214400 END::bigint,
         CASE p_kind WHEN 'standard' THEN 50000 WHEN 'demo' THEN 90000 ELSE 25000 END::bigint
$$;

-- Live lines one user may hold across the standard organisations they created.
CREATE OR REPLACE FUNCTION app.user_line_quota() RETURNS bigint
  LANGUAGE sql IMMUTABLE
  SET search_path = ''
AS $$ SELECT 100000::bigint $$;

REVOKE ALL ON FUNCTION app.storage_plan_bytes(), app.user_line_quota() FROM PUBLIC;

-- Definer: counts every row whatever the caller's RLS view and reads the
-- database size; only called by the trigger.
CREATE OR REPLACE FUNCTION app.tg_statement_import_quota() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_kind    public.org_kind;
  v_creator uuid;
  v_quota   record;
  v_lines   bigint;
BEGIN
  SELECT o.kind, o.created_by_id INTO v_kind, v_creator FROM public.organizations o WHERE o.id = NEW.org_id;
  PERFORM pg_advisory_xact_lock(hashtext('kmen.quota:' || NEW.org_id::text));
  SELECT q.* INTO v_quota FROM app.org_quota(v_kind) q;
  SELECT coalesce(sum(i.declared_row_count), 0) INTO v_lines
  FROM public.statement_imports i
  WHERE i.org_id = NEW.org_id AND i.status NOT IN ('discarded', 'failed');
  IF v_lines + NEW.declared_row_count > v_quota.max_lines THEN
    RAISE EXCEPTION 'quota exceeded: lines' USING errcode = '54000';
  END IF;

  IF v_kind = 'standard' THEN
    PERFORM pg_advisory_xact_lock(hashtext('kmen.quota_user:' || v_creator::text));
    SELECT coalesce(sum(i.declared_row_count), 0) INTO v_lines
    FROM public.statement_imports i
    JOIN public.organizations o ON o.id = i.org_id
    WHERE o.created_by_id = v_creator AND o.kind = 'standard' AND i.status NOT IN ('discarded', 'failed');
    IF v_lines + NEW.declared_row_count > app.user_line_quota() THEN
      RAISE EXCEPTION 'quota exceeded: lines per user' USING errcode = '54000';
    END IF;
  END IF;

  IF v_kind <> 'demo'
     AND pg_catalog.pg_database_size(pg_catalog.current_database()) + NEW.declared_row_count::bigint * 4400
         > app.storage_plan_bytes() * 8 / 10 THEN
    RAISE EXCEPTION 'quota exceeded: storage' USING errcode = '54000';
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION app.tg_statement_import_quota() FROM PUBLIC;

-- Unchanged from tenant_quotas except the organisation limit (5 → 3).
CREATE OR REPLACE FUNCTION app.create_organization(p_name text, p_kind public.org_kind DEFAULT 'standard')
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_user uuid := app.current_user_id();
  v_org  uuid;
  v_adv  uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'no user context' USING errcode = '42501';
  END IF;
  IF p_kind = 'demo' THEN
    RAISE EXCEPTION 'demo organisations are created by the seed only' USING errcode = '42501';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'invalid organisation name' USING errcode = '22023';
  END IF;
  IF p_kind = 'sandbox' THEN
    -- Serialise sandbox creation so concurrent requests cannot overshoot the caps.
    PERFORM pg_advisory_xact_lock(hashtext('kmen.sandbox_cap'));
    IF EXISTS (SELECT 1 FROM public.organizations o
               WHERE o.kind = 'sandbox' AND o.created_by_id = v_user AND o.expires_at > now()) THEN
      RAISE EXCEPTION 'sandbox per user' USING errcode = '53400';
    END IF;
    IF (SELECT count(*) FROM public.organizations o
        WHERE o.kind = 'sandbox' AND o.expires_at > now()) >= 25 THEN
      RAISE EXCEPTION 'sandbox capacity reached' USING errcode = '53400';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('kmen.org_limit:' || v_user::text));
    IF (SELECT count(*) FROM public.organizations o
        WHERE o.kind = 'standard' AND o.created_by_id = v_user) >= 3 THEN
      RAISE EXCEPTION 'quota exceeded: organisation limit' USING errcode = '54000';
    END IF;
  END IF;

  INSERT INTO public.organizations (id, name, kind, created_by_id, expires_at, created_at, updated_at)
  VALUES (uuidv7(), btrim(p_name), p_kind, v_user,
          CASE WHEN p_kind = 'sandbox' THEN now() + interval '7 days' END, now(), now())
  RETURNING id INTO v_org;

  INSERT INTO public.advisors (id, org_id, display_name, is_house, created_at, updated_at)
  VALUES (uuidv7(), v_org, 'Kancelář', true, now(), now())
  RETURNING id INTO v_adv;

  INSERT INTO public.memberships (id, org_id, user_id, role, advisor_id, created_at, updated_at)
  VALUES (uuidv7(), v_org, v_user, 'owner', v_adv, now(), now());

  INSERT INTO public.periods (id, org_id, month, status, created_at, updated_at)
  VALUES (uuidv7(), v_org, date_trunc('month', now() AT TIME ZONE 'Europe/Prague')::date, 'open', now(), now());

  INSERT INTO public.audit_events (id, org_id, actor_id, action, subject_type, subject_id, request_id, detail, created_at)
  VALUES (uuidv7(), v_org, v_user, 'org.create', 'organization', v_org,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('kind', p_kind), now());

  RETURN v_org;
END
$$;
