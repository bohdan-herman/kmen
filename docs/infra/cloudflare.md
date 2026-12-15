# Infrastructure: Cloudflare + Neon

> Stage: ARCHITECT · 2026-12-08, updated in M0. Config: [`wrangler.jsonc`](../../wrangler.jsonc).
> Nothing here has been created yet. Every step marked **(user)** needs the
> project owner's own account and is done by hand. Commands are for reference;
> they become scripts where sensible (`scripts/infra/*.sh`), without secrets.

## 1. Accounts and plans

| Service | Plan | Why | Cost |
|---|---|---|---|
| Cloudflare | **Workers Paid** (decided 2026-12-08; the owner subscribes before the first deploy) | Free has 10 ms CPU per request — not enough for SSR + validation + password hashing ([ADR 0002](../adr/0002-hosting-nextjs-on-workers-via-opennext.md)) | $5/month |
| Neon | Free | Postgres 18, 1 GB, scale-to-zero ([ADR 0001](../adr/0001-backend-neon-and-own-api.md)) | $0 |
| GitHub | Free | repo, Actions, environments | $0 |
| Anthropic | pay-as-you-go (M8) | mapping suggestions with `claude-haiku-5-5` (~$0.001 each) | ≤ $10/month cap + Console spend limit |

## 2. Resources per environment

| Resource | Preview | Production | Notes |
|---|---|---|---|
| Worker | `kmen-preview` | `kmen` | `wrangler deploy [--env preview]` after `opennextjs-cloudflare build` |
| Neon project | `kmen` (region **aws-eu-central-1**, Postgres 18) | same project | region cannot be changed later |
| Neon branch | `preview` (from `production`) | `production` (default branch) | `loadtest` branch created/deleted per load test |
| DB roles | `kmen_app`, `kmen_user` created by the first migration | same | password for `kmen_app` set per branch by the user |
| Hyperdrive | `kmen-preview` (**caching disabled**) | `kmen-prod` (**caching disabled**) | direct (unpooled) Neon host, user `kmen_app` |
| R2 bucket | `kmen-statements-preview` (EU) | `kmen-statements` (EU) | jurisdiction is permanent |
| Queue | `kmen-jobs-preview` + `kmen-jobs-preview-dlq` | `kmen-jobs` + `kmen-jobs-dlq` | |
| Rate limiting | namespaces 2101–2104 | 1101–1104 | in `wrangler.jsonc` |
| Cron | same schedules | same schedules | UTC |
| Turnstile widget | one widget, hostnames: `localhost`, `kmen-preview.bohdan-herman.workers.dev`, `kmen.bohdan-herman.workers.dev` | | site key public, secret key secret |
| AI Gateway (optional) | `kmen-preview` | `kmen` | authenticated; body logging off |

## 3. Bootstrap order (first time)

1. **(user)** Create the Neon project `kmen`: region `aws-eu-central-1`,
   Postgres 18. Copy the **owner** connection string, *direct* (unpooled) host:
   the Connect dialog shows the pooled host; remove `-pooler` from the host name.
   Store it as `DATABASE_URL_OWNER` in GitHub environment secrets (`preview`,
   `production`) and in the local `.env` (gitignored) only if you want to run
   migrations against Neon from your machine.
2. **(owner's go-ahead)** Run `npx prisma@7 migrate deploy` against the branch with its
   owner URL (`DATABASE_URL_OWNER=… npx prisma@7 migrate deploy`; format:
   `postgresql://<owner>:<password>@<direct-host>/neondb?sslmode=require&sslaccept=strict`,
   see the TLS note below): creates schemas,
   roles `kmen_user` and `kmen_app` (no password), tables and policies. For `preview`
   the deploy workflow does this on every push to `main`; then
   `DATABASE_URL_OWNER=… npx vitest run --project integration tests/integration/db-invariants.test.ts`
   checks the roles, grants and RLS on Neon.
3. **(user)** In the Neon SQL editor on branch `production` (the default branch; older Neon projects call it `main`):
   `ALTER ROLE kmen_app WITH PASSWORD '<generated, ≥ 60 bits of entropy>';`
   Do **not** create this role in the Console (Console roles join
   `neon_superuser`, which bypasses RLS —
   [Neon roles](https://neon.com/docs/manage/roles)).
4. **(user)** Create branch `preview` from `production`; set a *different* password
   for `kmen_app` on it.
5. **(user)** Create Hyperdrive configs (caching off is mandatory):
   ```sh
   npx wrangler hyperdrive create kmen-prod --caching-disabled \
     --connection-string="postgres://kmen_app:<PASSWORD>@<production-direct-host>/neondb?sslmode=require"
   npx wrangler hyperdrive create kmen-preview --caching-disabled \
     --connection-string="postgres://kmen_app:<PASSWORD>@<preview-direct-host>/neondb?sslmode=require"
   ```
   Put the returned ids into `wrangler.jsonc` (ids are not secrets). Verify with
   `npx wrangler hyperdrive get <id>` that caching is disabled.
   *Status 2026-12-08:* `kmen-preview` exists (Neon `preview` direct host,
   `kmen_app`, caching disabled, verified) and its id is in `wrangler.jsonc`;
   `kmen-prod` is still to be created.
6. **(user)** R2 and Queues:
   ```sh
   npx wrangler r2 bucket create kmen-statements --jurisdiction eu
   npx wrangler r2 bucket create kmen-statements-preview --jurisdiction eu
   npx wrangler queues create kmen-jobs && npx wrangler queues create kmen-jobs-dlq
   npx wrangler queues create kmen-jobs-preview && npx wrangler queues create kmen-jobs-preview-dlq
   ```
7. **(user)** Turnstile: create a widget (**invisible** mode, as the design
   asks — "Turnstile runs invisibly") with the hostnames
   `kmen-preview.bohdan-herman.workers.dev` and `kmen.bohdan-herman.workers.dev`
   (local development uses Cloudflare's test keys, so `localhost` is not
   needed); site key → `TURNSTILE_SITE_KEY` in `wrangler.jsonc` (`vars` and
   `env.preview.vars`, replacing the TODO; not a secret); secret →
   `wrangler secret put TURNSTILE_SECRET_KEY [--env preview]`.
8. **(user)** Secrets per environment:
   ```sh
   npx wrangler secret put BETTER_AUTH_SECRET [--env preview]      # openssl rand -base64 48
   npx wrangler secret put DEMO_ACCOUNT_PASSWORD [--env preview]
   # M8 (AI mapping suggestion):
   npx wrangler secret put ANTHROPIC_API_KEY [--env preview]
   npx wrangler secret put AI_GATEWAY_TOKEN [--env preview]
   ```
9. **(user)** GitHub: create environments `preview` and `production` (production
   with required reviewer = you); add `CLOUDFLARE_API_TOKEN` (custom token:
   *Account › Workers Scripts: Edit*, *Account › Account Settings: Read*; add
   *Workers R2 Storage*, *Queues*, *Hyperdrive* edit only if CI should manage
   them), `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_URL_OWNER` per environment.
   Optional: `NEON_API_KEY`, `NEON_PROJECT_ID` for the load-test branch.
   Set each environment's *Deployment branches and tags* to **Selected
   branches: `main`**. The deploy job also refuses any other ref
   (`github.ref == 'refs/heads/main'`, checked by `tests/unit/workflows.test.ts`),
   so a manual dispatch from an unreviewed branch never gets the secrets.
10. **(owner's go-ahead)** First deploy to `kmen-preview`: set the repository variable
    `DEPLOY_PREVIEW=true` and push `main` (workflow `deploy-preview.yml`: migrate →
    invariants → OpenNext build → deploy → `/api/health` smoke test: public
    liveness, then the deep check with a per-deploy token the workflow sets itself), or run it by
    hand with `workflow_dispatch`. `APP_URL` is already set:
    `https://kmen-preview.bohdan-herman.workers.dev` (preview),
    `https://kmen.bohdan-herman.workers.dev` (production).

**TLS on the owner URL (checked 2026-12-08, Prisma 7.10.1, pg 8.23.1).** The
Prisma CLI's schema engine enforces TLS for `sslmode=require` and verifies the
certificate with `sslaccept=strict`, but it does **not** understand
`sslmode=verify-full` or `verify-ca`: against a server without TLS it
connected in plain text. node-postgres, which the integration tests use with
the same URL, treats `require` as `verify-full` today and warns that pg v9 will
switch to libpq semantics (encryption without verification). So the documented
URL keeps `sslmode=require&sslaccept=strict` for the CLI, and
`tests/support/db.ts` rewrites it to `sslmode=verify-full` for node-postgres.
Hyperdrive connection strings keep `sslmode=require` (Hyperdrive's own
origin TLS setting; `verify-full` there needs a CA certificate uploaded to
Hyperdrive).

## 4. Deploy pipeline

- PR: typecheck, lint, unit, component, integration (Postgres 18 service),
  OpenNext build, e2e against `opennextjs-cloudflare preview`, audit, gitleaks;
  CodeQL separately.
- Push to `main`: `prisma migrate deploy` (preview branch, owner URL) →
  `opennextjs-cloudflare build` → `wrangler deploy --env preview` → smoke test
  `/api/health` (public liveness; then `wrangler secret put HEALTH_CHECK_TOKEN`
  with a fresh random value and the deep check through Hyperdrive + RLS) →
  Lighthouse CI against preview.
- Production: manual `workflow_dispatch` with environment approval: Neon
  snapshot (manual in Console on Free: one snapshot) → `migrate deploy` →
  `wrangler deploy` → smoke test. Rollback: `wrangler rollback` for code; for
  data, restore from the snapshot or the 6-hour history.

## 5. Limits we rely on (verified 2026-12-08)

| Limit | Value | Source |
|---|---|---|
| Workers CPU per request | Free 10 ms; **Paid 30 s default, up to 5 min** | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| Workers memory | 128 MB per isolate | same |
| Worker size | 64 MiB uncompressed (all plans, since 2026-09-04) | [changelog](https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/) |
| Request body | 100 MB (Free/Pro zones) | Workers limits |
| Subrequests | Free 50, Paid 10,000 | Workers limits |
| Requests | Free 100k/day; Paid 10M/month included | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| Cron / Queue consumer wall time | 15 min | Workers limits |
| Cron Triggers | Free 5 per account, Paid 1,000 | Workers limits |
| Hyperdrive | Free 100k queries/day (cached ones count); Paid unlimited; max query 60 s; caching on by default | [pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/), [limits](https://developers.cloudflare.com/hyperdrive/platform/limits/), [caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/) |
| Queues | message 128 KB; batch ≤ 100; retries ≤ 100; DLQ; Free 10k ops/day; Paid 1M ops/month included | [limits](https://developers.cloudflare.com/queues/platform/limits/), [pricing](https://developers.cloudflare.com/queues/platform/pricing/) |
| Rate Limiting binding | period 10 or 60 s; approximate, per location | [docs](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) |
| R2 | 10 GB-month, 1M Class A, 10M Class B per month free; egress free; 5 GiB single PUT | [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [limits](https://developers.cloudflare.com/r2/platform/limits/) |
| Turnstile (free) | up to 20 widgets, 10 hostnames each; server-side siteverify required; token valid 300 s | [plans](https://developers.cloudflare.com/turnstile/plans/), [validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) |
| Workers Logs | Paid: 50 GB/month ingestion included, 7-day retention | [observability pricing](https://developers.cloudflare.com/observability/pricing/) |
| AI Gateway | Free 10 gateways; authenticated gateways on by default | [limits](https://developers.cloudflare.com/ai-gateway/reference/limits/), [auth](https://developers.cloudflare.com/ai-gateway/configuration/authentication/) |
| Neon Free | 1 GB/project; 100 CU-hours/project/month; up to 2 CU; scale-to-zero after 5 min (cannot disable); 10 branches; 6 h restore history; 5 GB egress/project/month; exceeding CU/egress suspends compute until next month | [Neon plans](https://neon.com/docs/introduction/plans) |
| Neon connections | 0.25 CU → `max_connections` 112 | [pooling](https://neon.com/docs/connect/connection-pooling) |

## 6. Cron Triggers

| Cron (UTC) | Handler work |
|---|---|
| `15 1 * * *` | re-enqueue stale jobs, roll policy periods per org (as owner), delete discarded files > 7 days, purge expired invitations, sessions, verifications and rate-limit counters, self-check (dead jobs in 24 h, jobs without a heartbeat for an hour) |
| `30 1 * * *` | reset the shared demo (`app.demo_reset()` + the seed job, relative to the current month — this also replaces the monthly regeneration, ADR 0019); delete expired sandboxes as their owner; delete R2 prefixes of organisations that no longer exist |

Each run wakes Neon once for seconds; CU impact is negligible. Local testing
(verified in M0 against the custom `worker.ts` entry, after `npm run cf:build`):
`npx wrangler dev --test-scheduled`, then
`curl "http://localhost:8787/__scheduled?cron=15+1+*+*+*"`.

## 7. Local development

- `npm run db:up` → Postgres 18 in Docker on `localhost:57432` (superuser
  `postgres` for migrations, credentials in `docker-compose.yml`, local only).
- `npm run db:setup` → `prisma migrate deploy` + sets the local-only password of
  `kmen_app` (`scripts/db/local-app-password.sql`), matching
  `localConnectionString` in `wrangler.jsonc`, and raises the storage plan the
  import guard reads to 50 GiB (`scripts/db/local-storage-plan.sql`; deployed
  databases keep the migration's 1 GiB, ADR 0022).
- `.env.db` (from `.env.db.example`) holds the tooling URLs for the Prisma CLI and
  the integration tests. Not `.env`: Next.js, OpenNext and Wrangler load `.env`,
  and OpenNext bundles it into the Worker.
- `.dev.vars` (from `.dev.vars.example`) holds the Worker's local vars and
  secrets (`APP_ENV=local`, `APP_URL=http://localhost:3000`).
- `npm run dev` → `next dev` with `initOpenNextCloudflareForDev()` so bindings
  (Hyperdrive via `localConnectionString`, R2, Queues, rate limits) are emulated
  by Miniflare.
- `npm run preview` → `opennextjs-cloudflare build && opennextjs-cloudflare preview
  --port 3000` to test in the real Workers runtime (queue/cron handlers included).
  It needs no Cloudflare login.

## 8. Quota monitoring

- Neon Console → project usage (CU-hours, storage, egress); the daily self-check
  logs `ERROR` when Neon returns `53000` or storage > 800 MB.
- Workers analytics for requests/CPU; Queue backlog and DLQ depth.
- `ai_usage` sum vs `AI_MONTHLY_BUDGET_USD`; Anthropic Console spend limit.
