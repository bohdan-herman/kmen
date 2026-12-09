# ADR 0006 — Authentication: self-hosted Better Auth (not Neon Auth)

- Status: accepted (2026-12-08)
- Date: 2026-12-08

## Context

Supabase Auth is gone ([ADR 0001](0001-backend-neon-and-own-api.md)). We need
email + password sign-in, sessions in cookies, a seeded demo account, Turnstile
on sign-up, invitations into an organisation, and a verified user id that the
server writes into the RLS context ([ADR 0004](0004-authorisation-rls-enforced-prisma.md)).

Facts verified on 2026-12-08:

**Neon Auth ("Managed Better Auth")**
- GA; "Free: Up to 60,000 MAU per project"; data in the `neon_auth` schema of our
  database; branch-aware users ([about](https://neon.com/docs/auth/about),
  [branching](https://neon.com/docs/auth/branching-authentication)).
- **Runs Better Auth 1.7.12** (same page). Better Auth advisories published on
  2026-11-03 — revoked sessions staying valid with cookie cache
  (GHSA-fvxx-76fc-893x), organisation invitations accepted by unverified accounts
  (GHSA-fmh4-wcc4-5jm3, high) and others — are fixed in **1.7.16**
  ([advisories](https://github.com/better-auth/better-auth/security/advisories)).
  Whether Neon backported them is not documented.
- No captcha/Turnstile plugin in its supported list; organisation plugin
  "Partial" (fixed roles, no hooks); "Built-in signup restrictions are coming
  soon" ([roadmap](https://neon.com/docs/auth/roadmap),
  [organization](https://neon.com/docs/auth/guides/plugins/organization)).
- Session check: a signed `session_data` cookie cached for 300 s, otherwise a
  network call to Neon's auth server ([Next.js server reference](https://neon.com/docs/auth/reference/nextjs-server)).
- Default email sender is shared, rate-limited and "does not support
  verification links" ([production checklist](https://neon.com/docs/auth/production-checklist)).
- No Cloudflare Workers / OpenNext guide; only a generic compatibility line in
  the `@neon/auth` README.

**Better Auth, self-hosted**
- Latest `better-auth` 1.7.30 (2026-12-07); official Cloudflare Workers guide;
  Prisma adapter supports Prisma 7; UUID ids via
  `advanced.database.generateId: "uuid"`; captcha plugin with
  `provider: "cloudflare-turnstile"`; built-in rate limiting with
  `storage: "database"`; sessions 7 days by default; scrypt password hashing with
  overridable `password.hash/verify`
  ([Cloudflare guide](https://better-auth.com/docs/guides/cloudflare),
  [Prisma adapter](https://better-auth.com/docs/adapters/prisma),
  [database](https://better-auth.com/docs/concepts/database),
  [captcha](https://better-auth.com/docs/plugins/captcha),
  [rate limit](https://better-auth.com/docs/concepts/rate-limit),
  [sessions](https://better-auth.com/docs/concepts/session-management),
  [email & password](https://better-auth.com/docs/authentication/email-password)).
- On Workers: client IP must come from `cf-connecting-ip`
  (`advanced.ipAddress.ipAddressHeaders`), otherwise rate limiting collapses into
  one bucket; an auth instance at module scope must not hold a pooled DB client.
- Known risk: issue [#8860](https://github.com/better-auth/better-auth/issues/8860)
  — sign-up exceeded Workers CPU limits (pure-JS scrypt fallback on runtimes
  without `node:crypto` scrypt).

## Decision drivers

Security patch control, Turnstile on sign-up, documented Workers support, no
per-request network hop to a third party, and a user id we can put into
`app.user_id` with confidence.

## Decision

**Self-hosted Better Auth ≥ 1.7.30, pinned**, mounted at `/api/auth/[...all]`.

- **Tables** in schema `auth` (`auth.users`, `auth.sessions`, `auth.accounts`,
  `auth.verifications`, `auth.rate_limits`), modelled in Prisma with
  `@@schema("auth")`, UUID ids. Only `kmen_app` has privileges on `auth.*`;
  `kmen_user` has none.
- **Identity:** `public.profiles.id` = `auth.users.id` (FK, `ON DELETE CASCADE`),
  created by an `AFTER INSERT` trigger on `auth.users` — the Supabase "profile on
  signup" pattern, kept.
- **Per-request instance:** `createAuth(prisma, env)` builds Better Auth with the
  request's Prisma client (no module-scope pool).
- **Server check:** `auth.api.getSession({ headers })` in `getRequestContext()`;
  the returned `user.id` is the only source of `app.user_id`. **No cookie cache**
  in the MVP — revocation is immediate; the cost is one indexed lookup per
  request (re-evaluated against the p95 budget in M9).
- **Cookies:** `__Secure-` prefix, `HttpOnly`, `Secure`, `SameSite=Lax`; session
  7 days, `updateAge` 1 day; sign-out deletes the session row.
- **Sign-up:** email + password (min 12 chars, checked against a small
  breached-password list client- and server-side), Turnstile via the captcha
  plugin, Workers Rate Limiting per IP on `/api/auth/*`, Better Auth rate limits
  with `storage: "database"`. Sign-up creates an empty organisation where the
  user is `owner`; nothing else becomes visible, so **email verification is not
  required in the MVP**.
- **Invitations:** owner creates a single-use link (random 32-byte token, only
  its SHA-256 stored, 7-day expiry, role + optional advisor binding) and copies
  it; accepting requires being signed in. No email sending in the MVP.
- **Password reset / email verification / invitation emails:** later, with a
  transactional email provider (manual task when needed). MVP offers "change
  password" while signed in, and owner-issued one-time reset links
  ([ADR 0017](0017-owner-issued-password-reset-links.md)).
- **Demo account:** seeded, password shown on the sign-in page, cannot change
  its password or delete the organisation (guard in the app layer and a
  `profiles.is_demo` flag), data reset nightly.
- **Password hashing CPU:** M1 measures sign-up and sign-in CPU time on a
  preview deploy (budget ≤ 300 ms CPU). If exceeded, provide custom
  `password.hash/verify` with `node:crypto` `scrypt` (to verify in workerd) and
  the same parameters; the stored hash format stays compatible.
- **CSRF:** Better Auth checks `Origin` against `trustedOrigins`; server actions
  have Next's origin check; our mutating route handlers check `Origin` too.
- Organisation membership and roles are **our domain tables under RLS**, not the
  Better Auth organisation plugin.

## Consequences

Good: current security fixes on our schedule; Turnstile and IP-aware rate
limits; session check stays inside our own database; the user table is in the
same Postgres, so FKs and the profile trigger work.

Bad: we own upgrades (Dependabot + advisories watch), email flows are deferred,
and auth bugs are ours.

## Fallback

**Neon Auth.** Its tables are Better Auth tables in our database and the user id
is a UUID, so `app.user_id` and the RLS design do not change. Switch if
self-hosting costs exceed the budget (CPU on Workers) or if transactional email
becomes mandatory before we add a provider. Note: Neon Auth only runs on AWS
regions and does not work with IP Allow / Private Networking.
