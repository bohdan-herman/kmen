-- =============================================================================
-- Tenant quotas (security review M9: SEC-01, SEC-02; T-DOS-02, T-IN-02).
--
-- The whole service shares one Neon project (Free: 1 GB). Without aggregate
-- limits one organisation — the shared demo, which anyone can enter, or any
-- signed-up account — could fill it and stop writes for every tenant. The
-- limits live in the database, where no code path can skip them:
--
-- 1. Per organisation, by kind (app.org_quota): live statement files, their
--    bytes, and the lines of live imports (declared row count of imports that
--    are not discarded or failed). Checked by BEFORE triggers on
--    statement_files (insert, and reviving a discarded file) and
--    statement_imports (insert), serialised per organisation by an advisory
--    lock. A refusal is SQLSTATE 54000 'quota exceeded: …' (QUOTA_EXCEEDED).
--    The limits sit above what the demo seed writes (shared demo ≈ 143 files,
--    6.6 MB, 70,400 lines; a sandbox ≈ 45 files, 5,000 lines).
-- 2. Per user, in app.create_organization: at most 5 standard organisations
--    created and still existing ('organisation limit', 54000), and at most one
--    live sandbox ('sandbox per user', 53400). The global cap of 25 live
--    sandboxes stays: 25 × ≈ 8 MB is well inside the plan.
-- 3. app.maintenance_database_bytes(): the database size for the daily
--    self-check, which logs an error above 70 % of the plan.
-- =============================================================================

-- 1. Per-organisation quotas ---------------------------------------------------

CREATE OR REPLACE FUNCTION app.org_quota(p_kind public.org_kind,
  OUT max_files integer, OUT max_bytes bigint, OUT max_lines bigint)
  LANGUAGE sql IMMUTABLE
  SET search_path = ''
AS $$
  SELECT CASE p_kind WHEN 'standard' THEN 5000 WHEN 'demo' THEN 200 ELSE 100 END,
         CASE p_kind WHEN 'standard' THEN 2147483648 WHEN 'demo' THEN 52428800 ELSE 26214400 END::bigint,
         CASE p_kind WHEN 'standard' THEN 500000 WHEN 'demo' THEN 90000 ELSE 25000 END::bigint
$$;

-- Definer: counts every row of the organisation whatever the caller's RLS
-- view, reads the organisation's kind, and is only called by the triggers.
CREATE OR REPLACE FUNCTION app.tg_statement_file_quota() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_quota record;
  v_files bigint;
  v_bytes bigint;
BEGIN
  IF NEW.status = 'discarded' OR (TG_OP = 'UPDATE' AND OLD.status <> 'discarded') THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('kmen.quota:' || NEW.org_id::text));
  SELECT q.* INTO v_quota FROM public.organizations o, app.org_quota(o.kind) q WHERE o.id = NEW.org_id;
  SELECT count(*), coalesce(sum(f.size_bytes), 0) INTO v_files, v_bytes
  FROM public.statement_files f
  WHERE f.org_id = NEW.org_id AND f.status <> 'discarded' AND f.id <> NEW.id;
  IF v_files + 1 > v_quota.max_files THEN
    RAISE EXCEPTION 'quota exceeded: files' USING errcode = '54000';
  END IF;
  IF v_bytes + NEW.size_bytes > v_quota.max_bytes THEN
    RAISE EXCEPTION 'quota exceeded: bytes' USING errcode = '54000';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION app.tg_statement_import_quota() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_quota record;
  v_lines bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('kmen.quota:' || NEW.org_id::text));
  SELECT q.* INTO v_quota FROM public.organizations o, app.org_quota(o.kind) q WHERE o.id = NEW.org_id;
  SELECT coalesce(sum(i.declared_row_count), 0) INTO v_lines
  FROM public.statement_imports i
  WHERE i.org_id = NEW.org_id AND i.status NOT IN ('discarded', 'failed');
  IF v_lines + NEW.declared_row_count > v_quota.max_lines THEN
    RAISE EXCEPTION 'quota exceeded: lines' USING errcode = '54000';
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION app.org_quota(public.org_kind), app.tg_statement_file_quota(), app.tg_statement_import_quota() FROM PUBLIC;

CREATE TRIGGER statement_files_quota
  BEFORE INSERT OR UPDATE OF status ON public.statement_files
  FOR EACH ROW EXECUTE FUNCTION app.tg_statement_file_quota();
CREATE TRIGGER statement_imports_quota
  BEFORE INSERT ON public.statement_imports
  FOR EACH ROW EXECUTE FUNCTION app.tg_statement_import_quota();

-- 2. Per-user limits in app.create_organization --------------------------------
-- Unchanged from domain_tables except the two per-user checks.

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
        WHERE o.kind = 'standard' AND o.created_by_id = v_user) >= 5 THEN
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

-- 3. Database size for the daily self-check -------------------------------------

CREATE OR REPLACE FUNCTION app.maintenance_database_bytes() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$ SELECT pg_catalog.pg_database_size(pg_catalog.current_database()) $$;

REVOKE ALL ON FUNCTION app.maintenance_database_bytes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.maintenance_database_bytes() TO kmen_app;
