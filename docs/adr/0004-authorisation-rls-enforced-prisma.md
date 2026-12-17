# ADR 0004 — Authorisation: application checks plus RLS enforced on the Prisma path

- Status: accepted; writing definer functions amended by [ADR 0017](0017-owner-issued-password-reset-links.md);
  the read policies of `clients` and `policies` amended by [ADR 0021](0021-cross-book-visibility.md)
- Date: 2026-12-08

## Context

Kmen is multi-tenant (a brokerage = an organisation) with a second axis inside a
tenant: **advisors see only their own book and commissions**; the office manager
and owner see everything. Leaking one advisor's commissions to another is the
product's worst failure after cross-tenant leakage.

There is no Supabase: no `auth.uid()`, no `authenticated` role, no PostgREST.
Neon's Data API is opt-in and stays off. The only path to the data is our Worker,
which connects through Hyperdrive as one login role.

Facts verified on 2026-12-08:

- Table owners and roles with BYPASSRLS skip RLS; Neon's `neon_superuser` (all
  Console-created roles) carries BYPASSRLS; SQL-created roles do not and get
  only basic `public` privileges ([Neon roles](https://neon.com/docs/manage/roles),
  [Neon RLS testing guide](https://neon.com/guides/test-rls-on-neon-branches)).
- `set_config(name, value, true)` is the function form of `SET LOCAL` and reverts
  at transaction end; safe on transaction-mode poolers
  ([Neon pooling](https://neon.com/docs/connect/connection-pooling)).
- `SET ROLE` requires membership with the `SET` option; PostgreSQL 16+ lets a
  membership be granted `WITH INHERIT FALSE, SET TRUE`
  ([GRANT](https://www.postgresql.org/docs/current/sql-grant.html),
  [SET ROLE](https://www.postgresql.org/docs/current/sql-set-role.html)).
- Prisma's own RLS extension example uses batch transactions and warns it "is
  not intended to be used in production environments"
  ([prisma-client-extensions/row-level-security](https://github.com/prisma/prisma-client-extensions/tree/main/row-level-security)).

## Considered options

1. **App-layer checks only, Prisma connects as a role that bypasses RLS** —
   simple, but RLS becomes decoration and one missed `where` leaks data.
2. **RLS enforced on every runtime query, plus app-layer checks** — chosen.
3. Neon Data API with JWT (`pg_session_jwt`, `auth.user_id()`) — needs the HTTP
   path or a direct connection with startup parameters; no interactive
   transactions through Prisma. Rejected.

## Decision

### Roles (created by migration, no passwords in the repository)

| Role | Login | BYPASSRLS | Privileges | Used by |
|---|---|---|---|---|
| `neondb_owner` (owner) | yes | yes (via `neon_superuser`) | owns all objects | `prisma migrate deploy` from CI only; never in a Worker |
| `kmen_app` | yes | **no** | `auth.*` tables (Better Auth), `EXECUTE` on the read-only `app.maintenance_*` functions, membership in `kmen_user` **WITH INHERIT FALSE, SET TRUE** | Hyperdrive (the Worker) |
| `kmen_user` | no | **no** | per-operation grants on domain tables in `public`; every table has RLS policies `TO kmen_user` | every user-scoped transaction, after `SET LOCAL ROLE` |

Because `kmen_app` does **not inherit** `kmen_user`'s privileges, a query that
forgets to enter the user context fails with `permission denied` — **the system
fails closed**.

### Per-request context

`src/server/db/tx.ts` exports `withUserTx(ctx, fn)`:

```text
BEGIN
SET LOCAL ROLE kmen_user
SELECT set_config('app.user_id', $userId, true),
       set_config('app.org_id',  $orgId,  true),
       set_config('app.request_id', $requestId, true)
-- fn(tx): the feature's queries
COMMIT
```

- `ctx.userId` comes only from the verified Better Auth session
  ([ADR 0006](0006-authentication-better-auth.md)); `ctx.orgId` from the route
  segment, validated as a UUID. The policies themselves verify membership, so a
  forged `orgId` yields zero rows, not someone else's rows.
- Policies read the context through `app.current_user_id()`,
  `app.current_org_id()`, `app.current_member_role()` and
  `app.current_advisor_id()` — the last two are `SECURITY DEFINER`, `STABLE`,
  `SET search_path = ''`, owned by the owner role, so they can read
  `memberships` without recursive RLS. Policies wrap them in `(select …)` so
  Postgres evaluates them once per statement (initPlan).
- Interactive transaction limits: `maxWait 2 s`, `timeout 5 s` (Prisma defaults);
  queue jobs use `timeout 55 s`.

### Two layers, each tested on its own

1. **Application layer (primary for business rules):** every server action and
   route handler parses input with zod, loads the session, checks the member's
   role for the operation (`requireRole(ctx, 'manager')`) and calls a function in
   `src/server/**` that returns DTOs. Business rules (period locked, version
   conflict) live here too.
2. **Database layer (primary for visibility):** RLS on every table — tenant
   (`org_id = app.current_org_id()` and membership) and advisor scope
   (`advisor_id = app.current_advisor_id()` unless manager/owner). Triggers
   enforce invariants that must hold even if the app is wrong: closed periods are
   immutable, snapshots and audit events are append-only.

### Background work

- Queue consumers act **as the user who started the job** (`actorUserId` and
  `orgId` in the message) through the same `withUserTx`.
- Cron jobs call `app.maintenance_*` functions that **only list ids**
  (e.g. orgs with policies to roll over, stale jobs, expired sandboxes); every
  change is then made through `withUserTx` as the organisation's owner.
- **Exactly two `SECURITY DEFINER` functions write data**, and both act only for
  `app.current_user_id()`: `app.create_organization()` (org + owner membership +
  house advisor + first period, with a global sandbox cap) and
  `app.accept_invitation()` (validates the hashed token, adds the caller). They
  exist because a user who is not yet a member cannot pass the membership
  policies. (ADR 0017 adds `app.issue_password_reset()` and
  `app.consume_password_reset()` for owner-issued reset links.) Everything
  else that changes tenant data runs under RLS. Trigger
  functions (same-org checks, period lock, append-only) are definer functions
  that only *reject* writes.

## Consequences

Good: isolation holds even if a data-layer function forgets a filter; the
tenant-isolation suite can attack the database directly (connect as `kmen_app`,
set another user's context, expect zero rows); the design is plain Postgres and
moves to RDS unchanged.

Bad: every request is a transaction with three extra statements (~1–3 ms each
with placement next to the DB); policies add planning cost — mitigated by
initPlan wrapping and indexes on `org_id` / `advisor_id`; the team must
understand `SET ROLE` and GUCs (documented in `CLAUDE.md`).

## Fallback

If the RLS context proves too slow for the chunk-ingest hot path (measured in
M2), ingestion alone may run as `kmen_user` with `app.org_id` set but a
simplified insert-only policy (`WITH CHECK (org_id = app.current_org_id() and
app.current_member_role() in ('owner','manager'))`) — still enforced, never
bypassed. Switching to option 1 is **not** an allowed fallback.

## Links

- PostgreSQL RLS: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- Neon serverless driver, self-verification pattern with `set_config(…, true)`: https://neon.com/docs/serverless/serverless-driver-configuration
- `prisma/migrations/` (roles, policies, functions — the draft `db/rls.sql` became migrations in M0/M1.5), `docs/security/threat-model.md`
