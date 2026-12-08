# ADR 0003 — Database connectivity: Prisma 7 + `pg` through Hyperdrive (caching off)

- Status: accepted
- Date: 2026-12-08

## Context

Code runs on Workers; the database is Neon in Frankfurt. Every user request runs
inside an **interactive transaction** that sets the RLS context
([ADR 0004](0004-authorisation-rls-enforced-prisma.md)), so the driver must
support interactive transactions.

Facts verified on 2026-12-08:

- **Prisma:** 7.10.1 is the latest stable. The `prisma` CLI's npm `latest` tag
  now points at **8.0.0-rc.41**, and the Prisma 8 CLI "does not read
  `schema.prisma` and has no `generate`, `migrate dev`, or `db push` commands"
  ([release status](https://prisma.io/docs/orm/release-status?view=full)).
  `@prisma/client`, `@prisma/adapter-pg` and `@prisma/adapter-neon` still have
  `latest` = 7.10.1. Prisma 7 requires a driver adapter, ships ESM-only, reads
  the datasource URL from `prisma.config.ts`, and its `prisma-client` generator
  takes `runtime = "cloudflare"` ([Prisma 7 upgrade](https://www.prisma.io/docs/orm/more/upgrade-guides/upgrading-versions/upgrading-to-prisma-7),
  [generators](https://www.prisma.io/docs/orm/prisma-schema/overview/generators)).
- Prisma's Workers guide: "you create a new Prisma Client instance per request"
  ([Prisma 7 + Workers](https://www.prisma.io/docs/guides/v7/deployment/cloudflare-workers));
  OpenNext's DB how-to uses `PrismaPg` with `env.HYPERDRIVE.connectionString` and
  `maxUses: 1` ([OpenNext DB](https://opennext.js.org/cloudflare/howtos/db)).
- **Neon's Workers guide: "Hyperdrive is the recommended approach"**, with
  node-postgres and the **direct (unpooled)** connection string
  ([Neon + Workers](https://neon.com/docs/guides/cloudflare-workers),
  [Cloudflare Neon page](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/)).
- `@prisma/adapter-neon`: `PrismaNeon` (WebSocket `Pool`) supports interactive
  transactions; `PrismaNeonHttp` rejects them ("Transactions are not supported
  in HTTP mode"). In edge runtimes WebSocket connections "can't outlive a single
  request" ([Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)).
- **Hyperdrive:** transaction-mode pooling; `SET` inside a transaction takes
  effect and connections are `RESET` when returned; SQL-level `PREPARE`,
  `LISTEN/NOTIFY` and session advisory locks are unsupported
  ([pooling](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/),
  [supported features](https://developers.cloudflare.com/hyperdrive/reference/supported-databases-and-features/)).
  Max query duration 60 s; Paid plan: unlimited queries, up to 100 configs
  ([limits](https://developers.cloudflare.com/hyperdrive/platform/limits/),
  [pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)).
- **Hyperdrive query caching is ON by default** (max_age 60 s) and the cache key
  is undocumented; Cloudflare recommends a cache-disabled configuration for
  "auth, sessions, permissions, billing, and read-after-write"
  ([query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)).

## Decision drivers

Interactive transactions (RLS context), low latency per round trip, few moving
parts, and a credible fallback.

## Considered options

1. **`@prisma/adapter-pg` + `pg` via Hyperdrive → Neon direct endpoint** — chosen.
2. `@prisma/adapter-neon` (`PrismaNeon`, WebSocket) → Neon pooled endpoint.
3. `PrismaNeonHttp` — rejected: no interactive transactions.
4. Prisma 8 (`@prisma/orm-postgres`, `db.asUser()`) — rejected for now: release
   candidate; its CLI cannot run Prisma 7 schemas.

## Decision

- **Prisma 7.10.x, pinned** (`prisma@7.10.1`, `@prisma/client@7.10.1`,
  `@prisma/adapter-pg@7.10.1`); CI and scripts call `npx prisma@7`, never a bare
  `npx prisma`. Renovate/Dependabot ignore the `8.x` major until an ADR says so.
- Generator `prisma-client`, `runtime = "cloudflare"`, `moduleFormat = "esm"`,
  output `src/server/db/generated`.
- **One Hyperdrive config per environment, created with `--caching-disabled`.**
  RLS context lives in session settings that are invisible in the query text, so
  a cached result could be served to another tenant. This is a security control,
  not a tuning choice (threat model T-DB-03).
- Hyperdrive connects to the Neon **direct** endpoint as the login role
  `kmen_app`, **created with SQL, not in the Neon Console** — Console-created
  roles join `neon_superuser`, which carries BYPASSRLS
  ([Neon roles](https://neon.com/docs/manage/roles)).
- A **new `PrismaClient` per request** (and per queue batch) inside
  `src/server/db/client.ts`, `pg` with `maxUses: 1`, disposed with
  `ctx.waitUntil(prisma.$disconnect())`.
- Statement and idle timeouts are set on the login role (`ALTER ROLE kmen_app
  SET statement_timeout = '5s'`, `idle_in_transaction_session_timeout = '15s'`,
  `lock_timeout = '3s'`); long jobs raise them with `SET LOCAL` (≤ 50 s, under
  Hyperdrive's 60 s cap). `SET ROLE` does not apply role-level settings, so they
  must sit on the login role ([ALTER ROLE](https://www.postgresql.org/docs/current/sql-alterrole.html)).
- **Local development and CI** use a stock `postgres:18` container; Wrangler
  points the binding at it via
  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`
  ([local dev](https://developers.cloudflare.com/hyperdrive/configuration/local-development/)).
- **Migrations** never go through Hyperdrive: `prisma migrate deploy` uses the
  owner role over the direct URL, from CI only ([ADR 0005](0005-migrations-prisma-owns-ddl.md)).

## Consequences

Good: warm pooled connections near the database; standard `pg` semantics
(interactive transactions, `SET LOCAL`); the same code path locally, in CI and in
production; trivially portable to RDS.

Bad: two Cloudflare objects to manage per environment (Worker + Hyperdrive);
caching disabled means every read hits Neon (fine at our scale); Cloudflare's
own Prisma page now targets Prisma 8, so the OpenNext and Prisma v7 guides are
the references to follow.

## Fallback

Swap the adapter to `@prisma/adapter-neon` (`PrismaNeon`, WebSocket, pooled
endpoint `-pooler`). Only `src/server/db/client.ts` and one env var change; RLS
context code is driver-independent. Trigger: Hyperdrive outage or a connection
bug that blocks a milestone. Cost: a WebSocket + TLS handshake per request
(~3 extra round trips).

## Links

- Neon connection pooling (`SET LOCAL` safe, PgBouncer transaction mode): https://neon.com/docs/connect/connection-pooling
- Prisma 7 transactions (interactive defaults maxWait 2 s, timeout 5 s): https://www.prisma.io/docs/orm/v7/prisma-client/queries/transactions
- Neon Prisma guide: https://neon.com/docs/guides/prisma

## Verification log

- **2026-12-08, M0 (local):** the `prisma-client` generator with
  `runtime = "cloudflare"` runs in workerd (OpenNext preview, Hyperdrive
  binding emulated with `localConnectionString`) and in Node (Vitest compiles
  the same `*.wasm?module` import with a small plugin), so integration tests
  exercise the exact client the Worker runs. Turbopack's Node wasm loader makes
  file tracing pull in all of `node_modules`; OpenNext then turned every traced
  `.wasm` (Prisma CLI engines, PGlite, Playwright…) into a Worker module — 57 MiB
  uncompressed. `outputFileTracingExcludes` in `next.config.ts` brings the
  Worker to 11.6 MiB / 3.2 MiB gzip, and `npm run check:worker-size` guards it.
