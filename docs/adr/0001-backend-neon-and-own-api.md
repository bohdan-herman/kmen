# ADR 0001 — Backend: Neon Postgres + own API on Cloudflare Workers instead of Supabase

- Status: accepted (2026-12-08)
- Deciders: project author

## Context

Kmen needs Postgres with row-level security, authentication, file storage and
background jobs, at hobby-project cost, with a public demo that is always up.

A backend-as-a-service such as Supabase bundles Postgres, Auth, Storage,
Realtime and RLS, and was the obvious first candidate. Its Free plan, however,
grants only **two active free projects per user**
([Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase),
[pricing](https://supabase.com/pricing)) and **pauses a project after one week of
inactivity**, which would take a public demo down unless a keep-alive job runs.
Its client libraries also pull vendor-specific concepts (`auth.uid()`, the
`anon`/`authenticated` roles, PostgREST, Storage policies) into the domain code.

## Decision drivers

- A public demo that is up whenever someone opens the link.
- Postgres RLS must remain a real, enforced layer of tenant isolation.
- Portability: plain Postgres, an S3-compatible object store, no vendor SDK in
  domain code — so the product can move to AWS (RDS/Aurora, S3) or any managed
  Postgres without rewriting the data layer.
- No lock-in to one vendor's auth or data API.
- $0–10 per month.

## Considered options

1. **Supabase Free** — two-project limit and the pause policy; vendor concepts in
   domain code.
2. **Supabase Pro** ($25/month per organisation) — no pause, but costs more than
   the whole rest of the stack, and the lock-in concern remains.
3. **Neon Free + own API on Workers** — chosen.
4. Cloudflare D1 (SQLite) — no RLS, no Postgres.

## Decision

- **Database:** Neon Postgres 18, Free plan, one project (`kmen`), region
  `aws-eu-central-1` (Frankfurt). Verified on 2026-12-08: 100 projects per
  account, **1 GB storage per project** (20 GB per account), 100 CU-hours per
  project per month, autoscaling up to 2 CU, scale-to-zero after 5 minutes that
  **cannot be disabled on Free**, 10 branches per project, 6 hours of restore
  history, 5 GB egress per project per month
  ([Neon plans](https://neon.com/docs/introduction/plans),
  [pricing](https://neon.com/pricing)).
- **API:** our own code — Next.js route handlers and server actions running on
  Cloudflare Workers through OpenNext ([ADR 0002](0002-hosting-nextjs-on-workers-via-opennext.md)),
  a Queue consumer and a Cron handler in the same Worker.
- **Data access:** Prisma 7 through Hyperdrive ([ADR 0003](0003-database-connectivity-prisma-hyperdrive.md)),
  RLS enforced on the runtime path ([ADR 0004](0004-authorisation-rls-enforced-prisma.md)).
- **Auth:** self-hosted Better Auth ([ADR 0006](0006-authentication-better-auth.md)).
- **Files:** Cloudflare R2 ([ADR 0007](0007-file-storage-r2-worker-proxied.md)).
- **Realtime:** none in the MVP; short polling for job status
  ([ADR 0011](0011-background-jobs-queues-and-cron.md)).

What Supabase would have provided, and what replaces it:

| Supabase feature | Replacement in Kmen |
|---|---|
| Auth + `auth.users` + `auth.uid()` | Better Auth tables in schema `auth`; `app.current_user_id()` reads `app.user_id`, set per transaction by the server after it verified the session |
| PostgREST Data API | None. Neon's Data API stays **off** (it is opt-in per branch — [Neon Data API](https://neon.com/docs/data-api/get-started)); the only way to the data is our API |
| Storage + policies | R2 bucket behind the Worker; authorisation in the app, checked against RLS-protected rows |
| Realtime | Polling (MVP); Durable Object fan-out later |
| pg_cron | Cloudflare Cron Triggers (Neon's pg_cron runs only while the compute is awake — [Neon pg_cron](https://neon.com/docs/extensions/pg_cron)) |
| Keep-alive | Not needed: Neon suspends after 5 min and wakes in "a few hundred milliseconds" ([scale to zero](https://neon.com/docs/introduction/scale-to-zero)) |

## Consequences

Good:
- No pause: the demo database is always reachable; the cost is a cold start.
- RLS design no longer depends on a vendor's roles (`anon`, `authenticated`):
  we own the roles and the GUCs, which makes the isolation story explicit and
  testable on plain Postgres (CI uses a stock `postgres:18` container).
- Plain Postgres and an S3-compatible bucket map one-to-one to RDS/Aurora and S3.

Bad:
- More code we own: auth integration, file access, job status.
- **Cold start**: the first query after 5 idle minutes waits for the compute to
  wake (a few hundred ms; Prisma's docs note it "can be longer after more than
  7 days idle" — [Prisma PostgreSQL](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/postgresql)).
  Budgeted in the architecture NFRs and measured by the load test.
- 1 GB per project caps the demo and load-test data (sized in
  [docs/04-domain-and-seed-data.md](../04-domain-and-seed-data.md)).
- If CU-hours or egress run out, the compute is suspended until the next month
  (SQLSTATE `53000`) — monitored, see the infra doc.

## Fallback

If Neon Free limits are hit: Neon Launch is usage-based with no monthly minimum
($0.106 per CU-hour, $0.35 per GB-month). Moving to RDS or Supabase Pro needs
only a new connection string: the schema, roles and policies are plain Postgres.

## Links

- Neon plans: https://neon.com/docs/introduction/plans
- Neon pricing: https://neon.com/pricing
- Neon regions: https://neon.com/docs/introduction/regions
- Supabase pricing (2-project limit, pausing): https://supabase.com/pricing
