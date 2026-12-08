# ADR 0002 — Hosting: Next.js 16 on Cloudflare Workers via OpenNext

- Status: accepted (2026-12-08) — Workers Paid plan decided
- Date: 2026-12-08

## Context

Kmen runs Next.js 16 (App Router) on Cloudflare Workers through
`@opennextjs/cloudflare`: one deployable next to the edge features the product
needs anyway (WAF, Rate Limiting, Turnstile, Queues, Cron, R2, Hyperdrive), at
very low cost. Kmen is a dynamic, per-tenant app: nearly every page
reads tenant data, so ISR and full-route caching bring little. It also runs a
Queue consumer (matching) and Cron jobs.

Facts verified on 2026-12-08:

- `@opennextjs/cloudflare` latest is 1.20.20; its `next` peer range is
  `>=15.5.29 <16 || >=16.4.5` ([releases](https://github.com/opennextjs/opennextjs-cloudflare/releases)).
  Next.js latest is 16.5.x ([Next.js releases](https://github.com/vercel/next.js/releases/latest)).
- `proxy.ts` (Next 16's Node-runtime middleware) is **experimental** in the
  adapter: "experimental support since `@opennextjs/cloudflare` 1.20.3", with
  fixes still landing in 1.20.15–1.20.19 ([OpenNext Cloudflare](https://opennext.js.org/cloudflare)).
  Next.js 16 does not support the edge runtime in `proxy`; `middleware.ts`
  (edge) is deprecated but still works ([upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-16)).
- **Cache Components (`cacheComponents: true`) are "not fully supported on
  Cloudflare yet"** — build warning added in 1.20.18; work tracked in
  [opennextjs-cloudflare#1318](https://github.com/opennextjs/opennextjs-cloudflare/issues/1318).
- Extra handlers (`queue`, `scheduled`) are added with a custom worker entry that
  wraps the OpenNext handler ([custom worker](https://opennext.js.org/cloudflare/howtos/custom-worker)).
- Workers limits ([limits](https://developers.cloudflare.com/workers/platform/limits/),
  [pricing](https://developers.cloudflare.com/workers/platform/pricing/)):
  Free = **10 ms CPU per request**, 100,000 requests/day, 50 subrequests;
  Paid = $5/month, 30 s CPU default (up to 5 min), 10M requests and 30M CPU-ms
  included; 128 MB memory; worker size 64 MiB uncompressed on all plans since
  2026-09-04 ([changelog](https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/));
  Queue consumers and Cron get 15 minutes wall time.
- Zod below 4.5.0 uses much more memory per schema on Workers — the limits page
  says to use 4.5.0 or later.

## Decision drivers

SSR with a database round trip, zod validation of 2,000-row chunks and password
hashing do not fit reliably in 10 ms of CPU. The first click of someone trying
the public demo must work.

## Considered options

1. **Workers Free** — rejected: 10 ms CPU per request.
2. **Workers Paid ($5/month)** — chosen.
3. Vercel — first-class Next.js support, but queues, rate limiting, bot
   protection and object storage would come from separate vendors, and the
   database pooling story would differ from the rest of the platform.

## Decision

- **Workers Paid plan ($5/month), decided 2026-12-08** for preview and
  production (one subscription covers the account); the owner subscribes before
  the first deploy (M0.7). Local development needs no plan.
- OpenNext ≥ 1.20.20 with Next.js ≥ 16.5, pinned exactly.
- **Rendering:** dynamic SSR for app routes; the landing, sign-in and legal pages
  are static. **No Cache Components, no ISR, no `revalidateTag`** in the MVP —
  so no incremental cache, tag cache or DO queue bindings are needed. Data
  freshness comes from Postgres on every request. No client-side data cache
  library: Server Components render lists; mutations return the updated DTO for
  `useOptimistic` and then call `router.refresh()`.
- **`proxy.ts`** does only two things: generate the CSP nonce and redirect
  requests without a session cookie away from `/app/**` (a UX shortcut, never an
  authorisation decision — the data layer authorises every call). **M0 verifies
  it on a real preview deploy**; fallback below.
- **Custom worker entry** `worker.ts`: `fetch` from OpenNext, plus `queue`
  (matching jobs) and `scheduled` (Cron).
- **Placement:** `placement.region = "aws:eu-central-1"` so the fetch handler
  runs next to Neon in Frankfurt; a request makes 4–6 sequential round trips to
  Postgres (BEGIN, context, queries, COMMIT), and Cloudflare's Hyperdrive FAQ
  says placement takes per-query latency "from 20-30ms to 1-3ms" in that case
  ([Hyperdrive FAQ](https://developers.cloudflare.com/hyperdrive/reference/faq/),
  [placement](https://developers.cloudflare.com/workers/configuration/placement/)).
  Placement affects only fetch handlers; the Queue consumer is not placed, which
  is acceptable because matching is a few set-based statements.
- **Images:** no image optimisation binding (no user images); `images.unoptimized`.
- **Compatibility:** `nodejs_compat`, `global_fetch_strictly_public`,
  `compatibility_date` pinned at scaffold time (≥ 2026-12-01).

## Consequences

Good: one deployable that serves pages, API, queue and cron; edge TLS, WAF, rate
limiting and Turnstile next to the code; $5/month.

Bad: the adapter is a moving target (frequent releases with fixes) — pin exact
versions and keep an OpenNext build in CI; Cache Components cannot be used yet; placing
the Worker in Frankfurt adds ~10–20 ms TTFB for users far from it (acceptable for
a Czech product).

## Fallbacks

- `proxy.ts` broken on OpenNext → the same code in `middleware.ts` (edge
  runtime; it uses no Node APIs). Tracked as an M0 acceptance criterion.
- OpenNext regression on a Next.js patch → pin the last working pair; CI runs
  `opennextjs-cloudflare build` on every PR.

## Links

- OpenNext Cloudflare: https://opennext.js.org/cloudflare
- OpenNext caching overrides: https://opennext.js.org/cloudflare/caching
- OpenNext DB how-to (client per request): https://opennext.js.org/cloudflare/howtos/db
- Next.js 16 upgrade guide: https://nextjs.org/docs/app/guides/upgrading/version-16
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/

## Verification log

- **2026-12-08, M0 (local):** `src/proxy.ts` (Node-runtime proxy; Next.js
  requires it under `src/` when the app lives in `src/app`) runs in workerd
  through `opennextjs-cloudflare preview` with `@opennextjs/cloudflare` 1.20.20
  and Next.js 16.5.1. The build prints "Node.js middleware support is
  experimental in cloudflare". E2E tests assert the CSP nonce on every script,
  the security headers and the cookie-presence redirect on desktop and phone
  profiles. The `middleware.ts` fallback was not needed. Verification on the
  deployed preview is part of M0.7.
- **Rendering:** "the landing, sign-in and legal pages are static" is
  superseded by [ADR 0015](0015-csp-nonces-every-page-dynamic.md): a
  nonce-based CSP needs every page rendered per request.
