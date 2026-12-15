-- =============================================================================
-- At most three sandboxes per user per day (security re-check SEC-27).
--
-- One live sandbox per user (SEC-02) did not bound churn: an owner may delete
-- their sandbox, so create → seed → delete repeated at the RL_AUTH rate, each
-- cycle writing and deleting ≈ 8–10 MB and spending Neon compute that every
-- tenant shares. Creations are now counted per user and Prague day on the
-- profile (columns no runtime role may write: kmen_user holds UPDATE on
-- display_name, locale and updated_at only); the fourth answers
-- 'sandbox daily limit' (53400, SANDBOX_DAILY). A refusal rolls the count back.
-- =============================================================================

ALTER TABLE "profiles" ADD COLUMN "sandbox_day" DATE,
ADD COLUMN "sandboxes_on_day" SMALLINT NOT NULL DEFAULT 0;

-- Unchanged from storage_quotas except the daily count of sandboxes.
CREATE OR REPLACE FUNCTION app.create_organization(p_name text, p_kind public.org_kind DEFAULT 'standard')
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_user uuid := app.current_user_id();
  v_org  uuid;
  v_adv  uuid;
  v_made integer;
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
    UPDATE public.profiles p
    SET sandboxes_on_day = CASE WHEN p.sandbox_day = (now() AT TIME ZONE 'Europe/Prague')::date THEN p.sandboxes_on_day + 1 ELSE 1 END,
        sandbox_day = (now() AT TIME ZONE 'Europe/Prague')::date
    WHERE p.id = v_user
    RETURNING p.sandboxes_on_day INTO v_made;
    IF v_made > 3 THEN
      RAISE EXCEPTION 'sandbox daily limit' USING errcode = '53400';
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
