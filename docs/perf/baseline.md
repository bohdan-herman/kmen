# Performance baseline

Measured numbers only. Targets: [architecture §11](../02-architecture.md#11-non-functional-requirements).

## M0 — 2026-12-08 (local)

Machine: Apple Silicon laptop, Node 24.21, Docker Postgres 18.7. Build:
Next.js 16.5.1 (Turbopack), React 19.3.1, `@opennextjs/cloudflare` 1.20.20,
Prisma 7.10.1, Wrangler 4.171.1 / workerd 1.20261203.1.

### Worker bundle (`npm run check:worker-size`)

| Module | gzip | raw |
|---|---|---|
| `worker.js` (OpenNext server + app) | 1,497 KiB | 6,866 KiB |
| Prisma query compiler (`query_compiler_fast_bg.wasm`) | 1,115 KiB | 3,357 KiB |
| `resvg.wasm`, `yoga.wasm` (Next's OG image runtime, unused) | 545 KiB | 1,416 KiB |
| others (source-map, llhttp wasm, font) | 97 KiB | 231 KiB |
| **Total** | **3,254 KiB** (budget 4,096) | **11,869 KiB** |

Before `outputFileTracingExcludes` the same build was 19.4 MiB gzip / 57 MiB
raw (dev-tool wasm traced into the Worker, see ADR 0003 verification log).

### First-load JavaScript (Playwright, `tests/e2e/budgets.spec.ts`)

| Route | Measured (gzip) | Target | CI ceiling |
|---|---|---|---|
| `/` (landing) | **152.5 KiB** | 120 KiB — **not met** | 160 KiB |

Breakdown: the framework root chunks (React DOM, Next.js router and runtime,
Turbopack runtime) are 133 KiB before any application code; next-intl's client
runtime is 12.7 KiB; the rest is ~7 KiB. The 120 KiB target is below the
framework floor of Next.js 16.5 + React 19.3 — **open question for the
architecture owner** (raise the landing/sign-in budget, or accept the measured
value with this reason).

### TTFB in local workerd (`opennextjs-cloudflare preview`, 30 requests each)

| Request | p50 | p95 | Notes |
|---|---|---|---|
| `GET /api/health` (BEGIN, `SET LOCAL ROLE`, query, COMMIT) | 11.6 ms | 16.8 ms | first request after start: 366 ms (isolate start + wasm compile) |
| `GET /` (landing, dynamic) | 5.4 ms | 6.6 ms | |

These are local numbers without network distance; the targets apply to the
deployed preview.

### Pending: deployed preview (M0.7, blocked on the owner's resources)

| Metric | Target | Measured |
|---|---|---|
| Warm TTFB `/api/health` from CZ through Hyperdrive | ≤ 600 ms p75 (app routes) | _after M0.7_ |
| Cold TTFB after ≥ 6 min idle (Neon wake + isolate) | ≤ 2.5 s | _after M0.7_ |
