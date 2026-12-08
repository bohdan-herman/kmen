-- =============================================================================
-- Kmen — roles, grants, RLS policies, helper functions and triggers
-- ARCHITECT draft, 2026-12-08. NOT a migration yet.
--
-- The engineer splits this into Prisma migrations in M0/M1 (ADR 0005):
--   1. section 1–3 before the first `prisma migrate` table DDL (extensions,
--      schema `app`, roles);
--   2. sections 4–9 appended to the migration that creates the tables;
--   3. later tables bring their own policies in their own migration.
-- After that, the migrations are the source of truth and this file is deleted.
--
-- Model (ADR 0004):
--   neondb_owner  owner, BYPASSRLS via neon_superuser — migrations only (CI).
--   kmen_app      LOGIN, NOBYPASSRLS — Hyperdrive. Privileges only on auth.*,
--                 EXECUTE on read-only maintenance functions. Member of kmen_user
--                 WITH INHERIT FALSE, SET TRUE: it can SET ROLE but does not
--                 inherit table privileges → a query outside withUserTx fails.
--   kmen_user     NOLOGIN, NOBYPASSRLS — every user-scoped transaction:
--                   BEGIN;
--                   SET LOCAL ROLE kmen_user;
--                   SELECT set_config('app.user_id', $1, true),
--                          set_config('app.org_id',  $2, true),
--                          set_config('app.request_id', $3, true);
--                   …queries…
--                   COMMIT;
--
-- Requires PostgreSQL 16+ (GRANT … WITH INHERIT/SET) and 18 (uuidv7()).
-- Neon Data API stays disabled: nothing here is exposed over HTTP.
-- =============================================================================


-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Extensions and schemas
-- ─────────────────────────────────────────────────────────────────────────────

create extension if not exists pg_trgm;          -- fuzzy client-name suggestions

create schema if not exists app;                 -- helper functions only, no tables
create schema if not exists auth;                -- Better Auth tables (Prisma creates them)

revoke all on schema public from public;
revoke all on schema app    from public;
revoke all on schema auth   from public;

-- No function is executable by PUBLIC unless granted explicitly.
alter default privileges revoke execute on functions from public;
alter default privileges in schema app revoke execute on functions from public;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Roles (idempotent, no passwords in the repository)
--    The user sets kmen_app's password once per environment in the Neon SQL
--    editor:  ALTER ROLE kmen_app WITH PASSWORD '<≥ 60 bits of entropy>';
--    and puts it only into the Hyperdrive config. Do NOT create kmen_app in the
--    Neon Console: Console roles join neon_superuser (BYPASSRLS).
-- ─────────────────────────────────────────────────────────────────────────────

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'kmen_user') then
    create role kmen_user nologin nobypassrls noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'kmen_app') then
    create role kmen_app login nobypassrls noinherit;
  end if;
end
$$;

-- kmen_app may switch to kmen_user but does not inherit its privileges.
grant kmen_user to kmen_app with inherit false, set true;

-- Timeouts apply at login, so they sit on the login role (SET ROLE ignores
-- role-level settings). Jobs raise them with SET LOCAL (≤ 50 s; Hyperdrive caps
-- a query at 60 s).
alter role kmen_app set statement_timeout = '5s';
alter role kmen_app set lock_timeout = '3s';
alter role kmen_app set idle_in_transaction_session_timeout = '15s';

grant usage on schema public to kmen_user;
grant usage on schema app    to kmen_user, kmen_app;
grant usage on schema auth   to kmen_app;


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Context helpers
--    STABLE so the planner can evaluate them once; policies wrap them in
--    (select …) to force an initPlan per statement.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function app.current_user_id() returns uuid
  language sql stable
  set search_path = ''
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function app.current_org_id() returns uuid
  language sql stable
  set search_path = ''
as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

-- SECURITY DEFINER: reads memberships without recursing into memberships' RLS.
-- Owned by the owner role; fixed empty search_path; only reads rows for the
-- *current* user and org taken from the transaction context.
create or replace function app.current_member_role() returns public.member_role
  language sql stable security definer
  set search_path = ''
as $$
  select m.role
  from public.memberships m
  where m.org_id = app.current_org_id()
    and m.user_id = app.current_user_id()
$$;

create or replace function app.current_advisor_id() returns uuid
  language sql stable security definer
  set search_path = ''
as $$
  select m.advisor_id
  from public.memberships m
  where m.org_id = app.current_org_id()
    and m.user_id = app.current_user_id()
$$;

create or replace function app.is_manager() returns boolean
  language sql stable
  set search_path = ''
as $$ select coalesce(app.current_member_role() in ('owner', 'manager'), false) $$;

create or replace function app.is_owner() returns boolean
  language sql stable
  set search_path = ''
as $$ select coalesce(app.current_member_role() = 'owner', false) $$;

-- Organisation switcher runs before an org is chosen (app.org_id unset).
create or replace function app.is_member_of(p_org uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.org_id = p_org and m.user_id = app.current_user_id()
  )
$$;

-- Profiles of colleagues are visible (assignee pickers, "resolved by").
create or replace function app.shares_org_with(p_user uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships mine
    join public.memberships theirs on theirs.org_id = mine.org_id
    where mine.user_id = app.current_user_id()
      and theirs.user_id = p_user
  )
$$;

revoke all on function app.current_user_id(), app.current_org_id(),
  app.current_member_role(), app.current_advisor_id(), app.is_manager(),
  app.is_owner(), app.is_member_of(uuid), app.shares_org_with(uuid) from public;
grant execute on function app.current_user_id(), app.current_org_id(),
  app.current_member_role(), app.current_advisor_id(), app.is_manager(),
  app.is_owner(), app.is_member_of(uuid), app.shares_org_with(uuid) to kmen_user;


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Identity: auth schema (Better Auth) and profile-on-signup
-- ─────────────────────────────────────────────────────────────────────────────

-- Only the login role touches auth.*; kmen_user has no privileges there.
grant select, insert, update, delete on all tables in schema auth to kmen_app;
alter default privileges in schema auth grant select, insert, update, delete on tables to kmen_app;

alter table auth.users         enable row level security;
alter table auth.sessions      enable row level security;
alter table auth.accounts      enable row level security;
alter table auth.verifications enable row level security;
alter table auth.rate_limits   enable row level security;
-- Deny by default for every other role; kmen_app is the auth service.
create policy auth_users_app         on auth.users         for all to kmen_app using (true) with check (true);
create policy auth_sessions_app      on auth.sessions      for all to kmen_app using (true) with check (true);
create policy auth_accounts_app      on auth.accounts      for all to kmen_app using (true) with check (true);
create policy auth_verifications_app on auth.verifications for all to kmen_app using (true) with check (true);
create policy auth_rate_limits_app   on auth.rate_limits   for all to kmen_app using (true) with check (true);

-- Profile on signup (replaces Supabase's auth.users → profiles pattern).
create or replace function app.tg_create_profile() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, locale, created_at, updated_at)
  values (new.id, coalesce(nullif(new.name, ''), split_part(new.email, '@', 1)), 'cs', now(), now())
  on conflict (id) do nothing;
  return new;
end
$$;
revoke all on function app.tg_create_profile() from public;

create trigger users_create_profile
  after insert on auth.users
  for each row execute function app.tg_create_profile();

-- The FK profiles.id → auth.users.id (ON DELETE CASCADE) is created by Prisma
-- from the schema (Profile.user relation).


-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Narrow SECURITY DEFINER entry points that act only for the current user
--    (no cross-tenant power; covered by the isolation suite)
-- ─────────────────────────────────────────────────────────────────────────────

-- Creates an organisation with the caller as owner, a house advisor and the
-- first open period. Sandboxes are capped globally (storage budget).
create or replace function app.create_organization(p_name text, p_kind public.org_kind default 'standard')
  returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  v_user uuid := app.current_user_id();
  v_org  uuid;
  v_adv  uuid;
begin
  if v_user is null then
    raise exception 'no user context' using errcode = '42501';
  end if;
  if p_kind = 'demo' then
    raise exception 'demo organisations are created by the seed only' using errcode = '42501';
  end if;
  if length(btrim(p_name)) not between 2 and 120 then
    raise exception 'invalid organisation name' using errcode = '22023';
  end if;
  if p_kind = 'sandbox' and (
       select count(*) from public.organizations o
       where o.kind = 'sandbox' and o.expires_at > now()) >= 25 then
    raise exception 'sandbox capacity reached' using errcode = '53400';
  end if;

  insert into public.organizations (id, name, kind, created_by_id, expires_at, created_at, updated_at)
  values (uuidv7(), btrim(p_name), p_kind, v_user,
          case when p_kind = 'sandbox' then now() + interval '7 days' end, now(), now())
  returning id into v_org;

  insert into public.advisors (id, org_id, display_name, is_house, created_at, updated_at)
  values (uuidv7(), v_org, 'Kancelář', true, now(), now())
  returning id into v_adv;

  insert into public.memberships (id, org_id, user_id, role, advisor_id, created_at, updated_at)
  values (uuidv7(), v_org, v_user, 'owner', v_adv, now(), now());

  insert into public.periods (id, org_id, month, status, created_at, updated_at)
  values (uuidv7(), v_org, date_trunc('month', now())::date, 'open', now(), now());

  return v_org;
end
$$;

-- Accepts a single-use invitation for the caller. The token is hashed by the
-- server; only the hash crosses into SQL.
create or replace function app.accept_invitation(p_token_hash text) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  v_user uuid := app.current_user_id();
  v_inv  public.invitations%rowtype;
begin
  if v_user is null then
    raise exception 'no user context' using errcode = '42501';
  end if;

  select * into v_inv from public.invitations i
  where i.token_hash = p_token_hash
  for update;

  if not found or v_inv.accepted_at is not null or v_inv.expires_at <= now() then
    raise exception 'invitation invalid or expired' using errcode = '22023';
  end if;

  insert into public.memberships (id, org_id, user_id, role, advisor_id, created_at, updated_at)
  values (uuidv7(), v_inv.org_id, v_user, v_inv.role, v_inv.advisor_id, now(), now())
  on conflict (org_id, user_id) do nothing;

  update public.invitations
     set accepted_at = now(), accepted_by_id = v_user
   where id = v_inv.id;

  return v_inv.org_id;
end
$$;

revoke all on function app.create_organization(text, public.org_kind), app.accept_invitation(text) from public;
grant execute on function app.create_organization(text, public.org_kind), app.accept_invitation(text) to kmen_user;


-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Read-only maintenance discovery for Cron (EXECUTE by kmen_app only).
--    They return ids; every change is then made through withUserTx as the
--    returned owner user. No function here writes tenant data.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function app.maintenance_orgs_needing_rollover(p_as_of date)
  returns table (org_id uuid, owner_user_id uuid)
  language sql stable security definer
  set search_path = ''
as $$
  select distinct o.id, o.created_by_id
  from public.organizations o
  join public.policies p on p.org_id = o.id
  where p.status = 'active'
    and p.term_kind <> 'fixed'
    and p.current_period_end < p_as_of
$$;

create or replace function app.maintenance_stale_jobs(p_older_than interval)
  returns table (job_id uuid, org_id uuid, actor_user_id uuid, job_type public.job_type)
  language sql stable security definer
  set search_path = ''
as $$
  select j.id, j.org_id, j.actor_user_id, j.type
  from public.job_runs j
  where j.status in ('queued', 'running')
    and coalesce(j.heartbeat_at, j.created_at) < now() - p_older_than
  limit 500
$$;

create or replace function app.maintenance_expired_sandboxes(p_as_of timestamptz)
  returns table (org_id uuid, owner_user_id uuid)
  language sql stable security definer
  set search_path = ''
as $$
  select o.id, o.created_by_id
  from public.organizations o
  where o.kind = 'sandbox' and o.expires_at < p_as_of
  limit 100
$$;

create or replace function app.maintenance_discarded_files(p_older_than interval)
  returns table (org_id uuid, file_id uuid, r2_key text, owner_user_id uuid)
  language sql stable security definer
  set search_path = ''
as $$
  select f.org_id, f.id, f.r2_key, o.created_by_id
  from public.statement_files f
  join public.organizations o on o.id = f.org_id
  where f.status = 'discarded' and f.updated_at < now() - p_older_than
  limit 500
$$;

revoke all on function
  app.maintenance_orgs_needing_rollover(date),
  app.maintenance_stale_jobs(interval),
  app.maintenance_expired_sandboxes(timestamptz),
  app.maintenance_discarded_files(interval) from public;
grant execute on function
  app.maintenance_orgs_needing_rollover(date),
  app.maintenance_stale_jobs(interval),
  app.maintenance_expired_sandboxes(timestamptz),
  app.maintenance_discarded_files(interval) to kmen_app;


-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Integrity triggers (hold even if the application is wrong)
-- ─────────────────────────────────────────────────────────────────────────────

-- 7a. updated_at for raw-SQL updates (matching runs set-based UPDATEs).
create or replace function app.tg_set_updated_at() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;
-- Attach to every public table that has updated_at, e.g.:
--   create trigger set_updated_at before update on public.policies
--     for each row execute function app.tg_set_updated_at();
-- (the migration generates one trigger per table)

-- 7b. Same-org guard for optional single-column references.
--     Usage: tg_assert_same_org('policy_id', 'policies', 'advisor_id', 'advisors', …)
--     Arguments come from trigger definitions (never from users); %I quotes them.
create or replace function app.tg_assert_same_org() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  i        int := 0;
  v_col    text;
  v_table  text;
  v_ref    uuid;
  v_ok     boolean;
begin
  while i < tg_nargs loop
    v_col   := tg_argv[i];
    v_table := tg_argv[i + 1];
    v_ref   := (to_jsonb(new) ->> v_col)::uuid;
    if v_ref is not null then
      if v_table = 'profiles' then
        -- assignee must be a member of the row's org
        select exists (select 1 from public.memberships m
                       where m.org_id = new.org_id and m.user_id = v_ref) into v_ok;
      else
        execute format('select exists (select 1 from public.%I t where t.id = $1 and t.org_id = $2)', v_table)
          into v_ok using v_ref, new.org_id;
      end if;
      if not v_ok then
        raise exception '%.% references a row outside the organisation', tg_table_name, v_col
          using errcode = '23503';
      end if;
    end if;
    i := i + 2;
  end loop;
  return new;
end
$$;

create trigger memberships_same_org before insert or update on public.memberships
  for each row execute function app.tg_assert_same_org('advisor_id', 'advisors');
create trigger statement_imports_same_org before insert or update on public.statement_imports
  for each row execute function app.tg_assert_same_org('mapping_template_id', 'mapping_templates');
create trigger statement_lines_same_org before insert or update of policy_id, advisor_id on public.statement_lines
  for each row execute function app.tg_assert_same_org('policy_id', 'policies', 'advisor_id', 'advisors');
create trigger exceptions_same_org before insert or update of line_id, policy_id, advisor_id, assignee_id on public.exceptions
  for each row execute function app.tg_assert_same_org('line_id', 'statement_lines', 'policy_id', 'policies',
                                                        'advisor_id', 'advisors', 'assignee_id', 'profiles');
create trigger adjustments_same_org before insert on public.adjustments
  for each row execute function app.tg_assert_same_org('policy_id', 'policies', 'references_snapshot_id', 'payout_snapshots');
create trigger deadline_actions_same_org before insert or update on public.deadline_actions
  for each row execute function app.tg_assert_same_org('policy_id', 'policies', 'insurer_id', 'insurers',
                                                        'advisor_id', 'advisors', 'assignee_id', 'profiles');
create trigger invitations_same_org before insert on public.invitations
  for each row execute function app.tg_assert_same_org('advisor_id', 'advisors');

-- 7c. Closed periods are immutable (ADR 0010).
create or replace function app.tg_forbid_closed_period() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  v_row    record := coalesce(new, old);
  v_closed boolean;
begin
  -- Deleting a whole organisation cascades here; allow it once the parent is gone.
  if tg_op = 'DELETE' and not exists (select 1 from public.organizations o where o.id = old.org_id) then
    return old;
  end if;
  if tg_table_name = 'adjustments' then
    select p.status = 'closed' into v_closed from public.periods p where p.id = v_row.period_id;
  else
    select p.status = 'closed' into v_closed
    from public.periods p
    where p.org_id = v_row.org_id and p.month = v_row.period;
  end if;
  if coalesce(v_closed, false) then
    raise exception 'period is closed; record an adjustment in an open period instead'
      using errcode = '55000';
  end if;
  return coalesce(new, old);
end
$$;

create trigger statement_lines_period_lock before insert or update or delete on public.statement_lines
  for each row execute function app.tg_forbid_closed_period();
create trigger exceptions_period_lock before insert or update or delete on public.exceptions
  for each row execute function app.tg_forbid_closed_period();
create trigger adjustments_period_lock before insert or update or delete on public.adjustments
  for each row execute function app.tg_forbid_closed_period();

-- 7d. Append-only tables (also: no UPDATE/DELETE grants below).
create or replace function app.tg_append_only() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  v_org uuid := (to_jsonb(old) ->> 'org_id')::uuid;
begin
  -- Organisation deletion cascades into tenant-owned append-only tables (GDPR
  -- erasure of a whole tenant); allow it once the parent row is gone.
  if tg_op = 'DELETE' and v_org is not null
     and not exists (select 1 from public.organizations o where o.id = v_org) then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end
$$;
create trigger payout_snapshots_append_only before update or delete on public.payout_snapshots
  for each row execute function app.tg_append_only();
create trigger audit_events_append_only before update or delete on public.audit_events
  for each row execute function app.tg_append_only();
create trigger legal_rules_append_only before update or delete on public.legal_rules
  for each row execute function app.tg_append_only();
-- Test in M1: deleting an organisation removes its snapshots and audit events,
-- while a direct UPDATE/DELETE on a live organisation's rows is rejected.

-- 7e. Every organisation keeps at least one owner.
create or replace function app.tg_keep_an_owner() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if (tg_op = 'DELETE' or new.role <> 'owner') and old.role = 'owner'
     and exists (select 1 from public.organizations o where o.id = old.org_id)
     and not exists (select 1 from public.memberships m
                     where m.org_id = old.org_id and m.role = 'owner' and m.id <> old.id) then
    raise exception 'an organisation needs at least one owner' using errcode = '23514';
  end if;
  return coalesce(new, old);
end
$$;
create trigger memberships_keep_owner before update of role or delete on public.memberships
  for each row execute function app.tg_keep_an_owner();

revoke all on function app.tg_set_updated_at(), app.tg_assert_same_org(),
  app.tg_forbid_closed_period(), app.tg_append_only(), app.tg_keep_an_owner() from public;


-- ─────────────────────────────────────────────────────────────────────────────
-- 8. Check constraints (Prisma does not model them)
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.organizations       add constraint organizations_payout_day_chk  check (payout_day_of_month between 1 and 28);
alter table public.organizations       add constraint organizations_margin_chk      check (notice_send_by_margin_days between 0 and 30);
alter table public.advisors            add constraint advisors_ico_chk              check (registration_ico is null or registration_ico ~ '^[0-9]{8}$');
alter table public.advisor_splits      add constraint advisor_splits_bp_chk         check (split_bp between 0 and 10000);
alter table public.insurers            add constraint insurers_statement_day_chk    check (statement_day_of_month between 1 and 28);
alter table public.insurers            add constraint insurers_short_code_chk       check (short_code ~ '^[A-Z0-9]{2,8}$');
alter table public.commission_agreements add constraint agreements_rates_chk        check (first_year_rate_bp between 0 and 30000 and renewal_rate_bp between 0 and 30000 and (acquisition_bp is null or acquisition_bp between 0 and 30000));
alter table public.commission_agreements add constraint agreements_window_chk       check ((clawback_method in ('none', 'zdpz_50_pro_rata')) or clawback_window_months between 1 and 120);
alter table public.commission_agreements add constraint agreements_dates_chk        check (effective_to is null or effective_to > effective_from);
alter table public.clients             add constraint clients_ico_chk               check (ico is null or ico ~ '^[0-9]{8}$');
alter table public.policies            add constraint policies_premium_chk          check (premium_annual_minor > 0 and premium_annual_minor < 100000000000);
alter table public.policies            add constraint policies_period_chk           check (current_period_end > current_period_start);
alter table public.policies            add constraint policies_end_chk              check ((status = 'ended') = (end_reason is not null));
alter table public.policies            add constraint policies_key_chk              check (policy_key ~ '^[A-Z0-9]{1,40}$');
alter table public.statement_files     add constraint statement_files_size_chk      check (size_bytes between 1 and 15728640);
alter table public.statement_files     add constraint statement_files_sha_chk       check (sha256 ~ '^[0-9a-f]{64}$');
alter table public.statement_files     add constraint statement_files_period_chk    check (extract(day from period) = 1);
alter table public.statement_imports   add constraint statement_imports_counts_chk  check (declared_row_count between 1 and 200000 and declared_chunk_count between 1 and 100);
alter table public.import_chunks       add constraint import_chunks_rows_chk        check (row_count between 1 and 2000);
alter table public.statement_lines     add constraint statement_lines_line_no_chk   check (line_no > 0);
alter table public.statement_lines     add constraint statement_lines_amount_chk    check (abs(amount_minor) < 10000000000);
alter table public.statement_lines     add constraint statement_lines_period_chk    check (extract(day from period) = 1);
alter table public.normalization_rules add constraint normalization_rules_arg_chk   check (arg is null or length(arg) between 1 and 16);
alter table public.periods             add constraint periods_month_chk             check (extract(day from month) = 1);
alter table public.saved_views         add constraint saved_views_name_chk          check (length(name) between 1 and 60);


-- ─────────────────────────────────────────────────────────────────────────────
-- 9. Grants and RLS policies, table by table
--    Shorthands used in comments:
--      MEMBER   = org_id = (select app.current_org_id()) and (select app.current_member_role()) is not null
--      MANAGER  = org_id = (select app.current_org_id()) and (select app.is_manager())
--      OWN_BOOK = (select app.is_manager()) or advisor_id = (select app.current_advisor_id())
--    Every table: enable row level security; no policy for PUBLIC; policies TO kmen_user.
--    Indexes on org_id / advisor_id back every predicate (see schema.prisma).
-- ─────────────────────────────────────────────────────────────────────────────

revoke all on all tables in schema public from public;

-- profiles ------------------------------------------------------------------
alter table public.profiles enable row level security;
grant select, update on public.profiles to kmen_user;
create policy profiles_select on public.profiles for select to kmen_user
  using (id = (select app.current_user_id()) or app.shares_org_with(id));
create policy profiles_update on public.profiles for update to kmen_user
  using (id = (select app.current_user_id()))
  with check (id = (select app.current_user_id()));

-- organizations -------------------------------------------------------------
alter table public.organizations enable row level security;
grant select, update, delete on public.organizations to kmen_user;   -- insert via app.create_organization()
create policy organizations_select on public.organizations for select to kmen_user
  using (app.is_member_of(id));
create policy organizations_update on public.organizations for update to kmen_user
  using (id = (select app.current_org_id()) and (select app.is_owner()))
  with check (id = (select app.current_org_id()));
create policy organizations_delete on public.organizations for delete to kmen_user
  using (id = (select app.current_org_id()) and (select app.is_owner()) and kind <> 'demo');

-- memberships ---------------------------------------------------------------
alter table public.memberships enable row level security;
grant select, update, delete on public.memberships to kmen_user;     -- insert via functions
create policy memberships_select on public.memberships for select to kmen_user
  using (
    user_id = (select app.current_user_id())
    or (org_id = (select app.current_org_id()) and (select app.current_member_role()) is not null)
  );
create policy memberships_update on public.memberships for update to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_owner()))
  with check (org_id = (select app.current_org_id()));
create policy memberships_delete on public.memberships for delete to kmen_user
  using (
    org_id = (select app.current_org_id())
    and ((select app.is_owner()) or (user_id = (select app.current_user_id()) and role <> 'owner'))
  );

-- invitations ---------------------------------------------------------------
alter table public.invitations enable row level security;
grant select, insert, delete on public.invitations to kmen_user;     -- accept via app.accept_invitation()
create policy invitations_owner on public.invitations for all to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_owner()))
  with check (org_id = (select app.current_org_id()) and (select app.is_owner())
              and created_by_id = (select app.current_user_id()));

-- advisors (names visible to all members; changes by managers) ---------------
alter table public.advisors enable row level security;
grant select, insert, update on public.advisors to kmen_user;
create policy advisors_select on public.advisors for select to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.current_member_role()) is not null);
create policy advisors_write on public.advisors for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy advisors_update on public.advisors for update to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()));

-- advisor_splits (an advisor sees only their own split) ----------------------
alter table public.advisor_splits enable row level security;
grant select, insert on public.advisor_splits to kmen_user;
create policy advisor_splits_select on public.advisor_splits for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy advisor_splits_insert on public.advisor_splits for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- insurers, mapping_templates, normalization_rules (config: members read, managers write)
alter table public.insurers            enable row level security;
alter table public.mapping_templates   enable row level security;
alter table public.normalization_rules enable row level security;
grant select, insert, update on public.insurers, public.mapping_templates, public.normalization_rules to kmen_user;
grant delete on public.normalization_rules to kmen_user;

create policy insurers_select on public.insurers for select to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.current_member_role()) is not null);
create policy insurers_insert on public.insurers for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy insurers_update on public.insurers for update to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()));

create policy mapping_templates_select on public.mapping_templates for select to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy mapping_templates_insert on public.mapping_templates for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy mapping_templates_update on public.mapping_templates for update to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()));

create policy normalization_rules_all on public.normalization_rules for all to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- commission_agreements (rates are the office's business secret: managers only)
alter table public.commission_agreements enable row level security;
grant select, insert, update on public.commission_agreements to kmen_user;
create policy agreements_manager on public.commission_agreements for all to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- clients and policies (advisor sees and edits only their own book) -----------
alter table public.clients  enable row level security;
alter table public.policies enable row level security;
grant select, insert, update, delete on public.clients, public.policies to kmen_user;

create policy clients_select on public.clients for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy clients_insert on public.clients for insert to kmen_user
  with check (org_id = (select app.current_org_id())
              and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy clients_update on public.clients for update to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())))
  -- an advisor cannot hand a client to someone else
  with check (org_id = (select app.current_org_id())
              and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy clients_delete on public.clients for delete to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));

create policy policies_select on public.policies for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy policies_insert on public.policies for insert to kmen_user
  with check (org_id = (select app.current_org_id())
              and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy policies_update on public.policies for update to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())))
  with check (org_id = (select app.current_org_id())
              and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy policies_delete on public.policies for delete to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- statements: files, imports, chunks (raw statements contain everyone's
-- commissions → managers only) ------------------------------------------------
alter table public.statement_files   enable row level security;
alter table public.statement_imports enable row level security;
alter table public.import_chunks     enable row level security;
grant select, insert, update, delete on public.statement_files, public.statement_imports to kmen_user;
grant select, insert on public.import_chunks to kmen_user;

create policy statement_files_manager on public.statement_files for all to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy statement_imports_manager on public.statement_imports for all to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy import_chunks_manager on public.import_chunks for all to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- statement_lines (advisors see lines matched to their book) ----------------
alter table public.statement_lines enable row level security;
grant select, insert, update, delete on public.statement_lines to kmen_user;
create policy statement_lines_select on public.statement_lines for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy statement_lines_write on public.statement_lines for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy statement_lines_update on public.statement_lines for update to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()));
create policy statement_lines_delete on public.statement_lines for delete to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- exceptions (advisors read their own; managers resolve; an assignee may update)
alter table public.exceptions enable row level security;
grant select, insert, update, delete on public.exceptions to kmen_user;
create policy exceptions_select on public.exceptions for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager())
              or advisor_id = (select app.current_advisor_id())
              or assignee_id = (select app.current_user_id())));
create policy exceptions_insert on public.exceptions for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy exceptions_update on public.exceptions for update to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or assignee_id = (select app.current_user_id())))
  with check (org_id = (select app.current_org_id()));
create policy exceptions_delete on public.exceptions for delete to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- periods ---------------------------------------------------------------------
alter table public.periods enable row level security;
grant select, insert, update on public.periods to kmen_user;
create policy periods_select on public.periods for select to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.current_member_role()) is not null);
create policy periods_insert on public.periods for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy periods_update on public.periods for update to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()))
  with check (org_id = (select app.current_org_id()));

-- payout_snapshots and adjustments (append-only; advisors see their own) -------
alter table public.payout_snapshots enable row level security;
alter table public.adjustments      enable row level security;
grant select, insert on public.payout_snapshots, public.adjustments to kmen_user;   -- no update/delete
create policy payout_snapshots_select on public.payout_snapshots for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy payout_snapshots_insert on public.payout_snapshots for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy adjustments_select on public.adjustments for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy adjustments_insert on public.adjustments for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and (select app.is_manager())
              and created_by_id = (select app.current_user_id()));

-- deadline_actions ------------------------------------------------------------
alter table public.deadline_actions enable row level security;
grant select, insert, update, delete on public.deadline_actions to kmen_user;
create policy deadline_actions_select on public.deadline_actions for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager())
              or advisor_id = (select app.current_advisor_id())
              or assignee_id = (select app.current_user_id())));
create policy deadline_actions_insert on public.deadline_actions for insert to kmen_user
  with check (org_id = (select app.current_org_id())
              and ((select app.is_manager()) or advisor_id = (select app.current_advisor_id())));
create policy deadline_actions_update on public.deadline_actions for update to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager())
              or advisor_id = (select app.current_advisor_id())
              or assignee_id = (select app.current_user_id())))
  with check (org_id = (select app.current_org_id()));
create policy deadline_actions_delete on public.deadline_actions for delete to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));

-- saved_views -----------------------------------------------------------------
alter table public.saved_views enable row level security;
grant select, insert, update, delete on public.saved_views to kmen_user;
create policy saved_views_select on public.saved_views for select to kmen_user
  using (org_id = (select app.current_org_id())
         and (user_id = (select app.current_user_id())
              or (is_shared and (select app.current_member_role()) is not null)));
create policy saved_views_write on public.saved_views for all to kmen_user
  using (org_id = (select app.current_org_id()) and user_id = (select app.current_user_id()))
  with check (org_id = (select app.current_org_id()) and user_id = (select app.current_user_id()));

-- audit_events (append-only; managers read) -----------------------------------
alter table public.audit_events enable row level security;
grant select, insert on public.audit_events to kmen_user;
create policy audit_events_select on public.audit_events for select to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy audit_events_insert on public.audit_events for insert to kmen_user
  with check ((org_id is null or org_id = (select app.current_org_id()))
              and actor_id = (select app.current_user_id()));

-- ai_usage --------------------------------------------------------------------
alter table public.ai_usage enable row level security;
grant select, insert on public.ai_usage to kmen_user;
create policy ai_usage_select on public.ai_usage for select to kmen_user
  using (org_id = (select app.current_org_id()) and (select app.is_manager()));
create policy ai_usage_insert on public.ai_usage for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and user_id = (select app.current_user_id()));
-- The global monthly budget check needs the sum across orgs; expose it as a
-- number only:
create or replace function app.ai_spend_this_month_micro_usd() returns bigint
  language sql stable security definer
  set search_path = ''
as $$
  select coalesce(sum(u.cost_micro_usd), 0)::bigint
  from public.ai_usage u
  where u.created_at >= date_trunc('month', now())
$$;
revoke all on function app.ai_spend_this_month_micro_usd() from public;
grant execute on function app.ai_spend_this_month_micro_usd() to kmen_user;

-- job_runs (jobs run as their actor) ------------------------------------------
alter table public.job_runs enable row level security;
grant select, insert, update on public.job_runs to kmen_user;
create policy job_runs_select on public.job_runs for select to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or actor_user_id = (select app.current_user_id())));
create policy job_runs_insert on public.job_runs for insert to kmen_user
  with check (org_id = (select app.current_org_id()) and actor_user_id = (select app.current_user_id()));
create policy job_runs_update on public.job_runs for update to kmen_user
  using (org_id = (select app.current_org_id())
         and ((select app.is_manager()) or actor_user_id = (select app.current_user_id())))
  with check (org_id = (select app.current_org_id()));

-- legal_rules (global reference data, read-only) --------------------------------
alter table public.legal_rules enable row level security;
grant select on public.legal_rules to kmen_user;
create policy legal_rules_read on public.legal_rules for select to kmen_user using (true);


-- ─────────────────────────────────────────────────────────────────────────────
-- 10. File storage (R2) — there are no storage policies in Postgres.
--     Access to an object is decided in the app by reading the RLS-protected
--     statement_files row inside withUserTx (managers of the org only); the R2
--     key never leaves the server (ADR 0007).
-- ─────────────────────────────────────────────────────────────────────────────


-- ─────────────────────────────────────────────────────────────────────────────
-- 11. CI invariants (run after `migrate deploy`; must return zero rows)
-- ─────────────────────────────────────────────────────────────────────────────

-- Every table in public has RLS enabled …
--   select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
--   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
-- … and at least one policy.
--   select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
--   where n.nspname = 'public' and c.relkind = 'r'
--     and not exists (select 1 from pg_policy p where p.polrelid = c.oid);
-- kmen_app holds no privilege on any public table.
--   select table_name, privilege_type from information_schema.role_table_grants
--   where grantee = 'kmen_app' and table_schema = 'public';
-- No runtime role can bypass RLS.
--   select rolname from pg_roles where rolname in ('kmen_app', 'kmen_user') and (rolbypassrls or rolsuper);
-- Every SECURITY DEFINER function pins search_path.
--   select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'app' and p.prosecdef
--     and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%');
