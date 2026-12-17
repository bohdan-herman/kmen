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

| Route | Measured (gzip) | Budget (CI ceiling) |
|---|---|---|
| `/` (landing) | **152.5 KiB** | 160 KiB |

Breakdown: the framework root chunks (React DOM, Next.js router and runtime,
Turbopack runtime) are 133 KiB before any application code; next-intl's client
runtime is 12.7 KiB; the rest is ~7 KiB. The original 120 KiB target was below
the framework floor of Next.js 16.5 + React 19.3; on 2026-12-08 it was replaced
by a **160 KiB ceiling** = floor (≈ 133 KiB) + ≤ 27 KiB of own code
(architecture §11.1).

### TTFB in local workerd (`opennextjs-cloudflare preview`, 30 requests each)

| Request | p50 | p95 | Notes |
|---|---|---|---|
| `GET /api/health` (BEGIN, `SET LOCAL ROLE`, query, COMMIT) | 11.6 ms | 16.8 ms | first request after start: 366 ms (isolate start + wasm compile) |
| `GET /` (landing, dynamic) | 5.4 ms | 6.6 ms | |

These are local numbers without network distance; the targets apply to the
deployed preview.

### Deployed preview (M0.7)

Measured on 2026-12-17; see [Preview deploy — 2026-12-17](#preview-deploy--2026-12-17).

| Metric | Target | Measured |
|---|---|---|
| Warm TTFB from CZ, public routes (`/`, `/sign-in`, `/api/health`) | ≤ 600 ms p75 (app routes) | p75 32–108 ms on a reused connection |
| Warm TTFB through Hyperdrive (signed-in app routes) | ≤ 600 ms p75 | _not yet: needs a session (see below)_ |
| Cold TTFB after ≥ 6 min idle (Neon wake + isolate) | ≤ 2.5 s | 162–209 ms on routes without a DB query; Neon wake _not yet_ |

## M1 — 2026-12-08 (local)

Same machine and toolchain; Better Auth 1.7.30, React Aria Components 1.23.0,
lucide-react 1.89.0 added.

### First-load JavaScript (`tests/e2e/budgets.spec.ts`, gzip)

| Route | Measured | Ceiling |
|---|---|---|
| `/` (landing) | **152.1 KiB** | 160 KiB |
| `/sign-in` | **158.8 KiB** | 160 KiB |

On the way: sign-in first measured 168.9 KiB. Removed: both message files in
every page's bundle through `global-error.tsx` (−6.6 KiB on every page),
`next/link` and its prefetching on the auth pages, the lucide-react runtime
there (−2 KiB). See ADR 0016.

### Worker bundle (`npm run check:worker-size`)

**3,973 KiB gzip** of 4,096 (15,258 KiB raw). Better Auth from its default
entry measured 4,103 KiB (its Kysely adapter, bundled twice by Turbopack);
the `minimal` entry fixed that. Headroom is 123 KiB; the unused OG-image wasm
(`resvg` + `yoga`, ~545 KiB) is the next candidate, but OpenNext patches that
library itself, so it needs a deliberate change.

### Auth in local workerd (`opennextjs-cloudflare preview`, wall time per request)

| Request | Result |
|---|---|
| `POST /api/auth/sign-in/email`, correct password (12 runs, distinct IPs) | p50 **70 ms**, min 59 ms, max 267 ms (first) |
| same, unknown e-mail | p50 52 ms |
| `POST /api/auth/sign-up/email` (incl. a siteverify round trip to Cloudflare) | 252 ms |

The bundled hash is `node:crypto` `scrypt` (N 16384, r 16), chosen by Better
Auth's `workerd` export condition — native, not the pure-JS fallback that
issue #8860 describes. CPU time on the deployed preview (M1.8 budget
≤ 300 ms) is still to be measured.

## M3 — 2026-12-09 (not measured)

The code phase runs only typecheck and lint. To measure in M9:

- Matching DB time per 10k lines (budget ≤ 5 s): `EXPLAIN (ANALYZE, BUFFERS)`
  of each step of `matchImport` on the demo's waiting month (5,712 lines) and
  on the 50k bench file; the hot joins are `statement_lines (import_id)`,
  `policies (org_id, insurer_id, policy_key)` and the trigram GIN index on
  `clients.display_name`.
- Enqueue → ready (budget ≤ 8 s for 10k lines on preview): `job_runs`
  `created_at` → `finished_at`.
- Sandbox seed (budget ≤ 60 s, M7): sum of the 14 `seed_sandbox` stages plus
  the 132 `match_import` jobs they queue.
- Worker bundle after the seed job joined it (SheetJS writer + parser):
  `npm run check:worker-size` (checklist M3-1).

## M4 — 2026-12-09 (not measured)

To measure in M9 (budgets from roadmap M4):

- Inbox page DB time ≤ 15 ms and group counts ≤ 30 ms: `EXPLAIN (ANALYZE,
  BUFFERS)` of the `groupBy (group_key, kind)` over open exceptions of the
  demo period (247 rows; expected on `exceptions_open_groups_idx`) and of a
  group's first page (`group_key`, `id > $after`, limit 10).
- Bulk resolve of 1,000 items p95 ≤ 800 ms: one `UPDATE … FROM unnest(ids,
  versions)` plus the conflict read; k6 or a scripted loop on preview.
- Select-all 1,000 + bulk action INP ≤ 100 ms (lab, Playwright trace): the
  group is selected from loaded rows only ("Zobrazit všech N" loads 200 per
  page), rendering 1,000 rows without virtualisation is the risk to watch.
- Inbox route JS ≤ 190 KB: `npm run check:client-bundle` after `cf:build`.

## M6 — 2026-12-09 (not measured)

To measure in M9 (budgets from roadmap M6):

- Close period for 6,000 lines ≤ 2 s: `period.close` on the demo's waiting
  month; `EXPLAIN (ANALYZE, BUFFERS)` of `advisorTotals` (expected on
  `statement_lines (org_id, period, id)` and the new
  `adjustments (org_id, advisor_id, period_id)`).
- Payouts view DB ≤ 30 ms: `getPayouts` for the largest book (~1,500 lines a
  month) — snapshot list, open-period estimates and the month's lines.
- Periods list: `periodFacts` runs lateral aggregates per period (36 max);
  check it stays within the page budget with 13 periods × 5,700 lines.

## M9 — 2026-12-10 (local, verification phase)

Apple Silicon laptop, 10 cores, shared with other work (load average 10–14
during the runs, so timings are upper bounds); Postgres 18 in Docker; Worker in
local workerd (`opennextjs-cloudflare preview`). Nothing measured on Neon or
the deployed preview yet.

### Worker bundle (`npm run check:worker-size`) — over budget

**6,602 KiB gzip** of the 4,096 KiB budget (26,555 KiB raw). The Workers Paid
hard limit (10 MiB gzip) is met, so it deploys; the budget is not.

| File | gzip | raw |
|---|---|---|
| `worker.js` (Next.js, React, Better Auth, Prisma client, SheetJS for the seed job) | 3,730 KiB | 18,195 KiB |
| `query_compiler_fast_bg.wasm` (Prisma) | 1,115 KiB | 3,357 KiB |
| the same wasm a second time, traced from `src/server/db/generated/internal` | 1,115 KiB | 3,357 KiB |
| `resvg.wasm` (OG images, unused) | 517 KiB | 1,346 KiB |
| `Geist-Regular.ttf.bin` (OG images, unused) | 58 KiB | 123 KiB |
| `yoga.wasm` (OG images, unused) | 28 KiB | 70 KiB |
| `mappings.wasm`, `llhttp.wasm` | 39 KiB | 108 KiB |

Even without the duplicate Prisma wasm and the OG-image files the bundle is
≈ 4,880 KiB. Getting under 4,096 needs a second Worker for the jobs (seed,
SheetJS) or a higher budget — a decision for the owner (checklist M3-1).

### Client bundles

| Check | Result |
|---|---|
| `check:client-bundle` | clean: 61 files, 18 server-only markers |
| `check:parser-bundle` | parser worker 136.7 KB gzip in 1 chunk (budget 300 KB) |

### First-load JavaScript (`tests/e2e/budgets.spec.ts`, gzip, ceiling 160 KiB)

| Route | Measured |
|---|---|
| `/` | **140.7 KiB** |
| `/sign-in` | **147.2 KiB** |
| `/sign-up` | **150.1 KiB** |
| `/reset-password` | **146.8 KiB** |
| `/invite` | **149.0 KiB** |
| `/app/new` (signed in) | **144.1 KiB** |

### Parse benchmark (e2e `import.spec.ts` › parse budget, budget 3 s, no long task)

Eleven bench files, 50,036 rows, from file pick to "bez chyb" on all eleven,
desktop Chromium:

| Run | Elapsed | Long tasks > 50 ms |
|---|---|---|
| suite at 2 workers | **1,486 ms** | none |
| suite at 5 workers, machine load ≈ 14 | 3,112 ms (failed the 3 s budget) | none |

The budget holds when the browser gets a core; the second row is CPU
starvation of the test machine, not the parser.

#### First pull-request CI run (2026-12-16) and the fix (2026-12-17)

The hosted runner (4 vCPU, two Playwright workers beside workerd) measured
**3,681 ms**, then **3,245 ms** on the retry. Two things were in that number:

- **The check itself.** A locator assertion polls at 0, 20, 50, 100, 100 ms
  and then every 500 ms, so the measured time was the next poll after the
  last file, up to ½ s late. The test now polls the same locator every 20 ms
  (`expect.poll`); the budget and the start (before the picker click) are
  unchanged.
- **The parse.** A Chrome trace of one local run: the page's main thread was
  busy 96 ms of the run, the worker the rest — the parser, not the page, is
  the critical path. Changes:
  - two parser workers (one per core beside the page's thread, at most two),
    one file per worker at a time, in the order dropped;
  - the workers start when the picker opens or files are dragged over, so
    their load and compile overlap the person choosing files;
  - dates are formatted with arithmetic instead of a `Date` per cell, and the
    raw-cell snapshot works out each column label's JSON size once per sheet
    (Node, 3 warm rounds: row mapping 147 → 128 ms for the 50,036 rows).

Local, desktop Chromium, test alone, median of 3–4 runs:

| Measure | Before | After |
|---|---|---|
| Last file shown, in-page clock from `setFiles` | 460 ms | 360 ms |
| First file shown | 197 ms | 131 ms |
| Test's elapsed (picker click → all 11 "bez chyb") | 840 ms | 420 ms |
| Long tasks > 50 ms on the main thread | none | none |

CI after the fix (run 50011333923, 2026-12-17): the budget test passed on the
first attempt on desktop, with no long task, inside the full suite (125
passed). The exact elapsed time is only in the HTML report's `parse-ms`
annotation, which CI uploads on failure only.

The next run of the same code, the push to `main` after the merge (run
50015711350), measured **3,825 ms** and **3,035 ms** on the retry. With the
code unchanged between the two runs, the ≈ 0.8 s spread is the shared runner.
Decision (architecture §11.1): the target stays 3.0 s and gates local runs;
CI fails only above a **4.5 s** ceiling, and the test prints
`parse-ms <elapsed> ms` to the CI log on every run, pass or fail.

### Sandbox seed (reduced generator, docs/04 §5)

| Measure | Result |
|---|---|
| Policies | 1,567 |
| Statement lines | 4,975 (3,717 in 3 closed months + 1,258 in the waiting month's 11 files) |
| Row data | ≈ 4.5 MB; ≈ 8 MB with indexes as seeded, ≈ 10 MB with the waiting month imported |
| Seed job wall time (6 stages) | ≈ 11.4 s: book 1.1 s, 3 history months 7.7 s, waiting files 2.4 s, close 0.2 s (budget 60 s) |

### Test suites (wall time)

| Suite | Time |
|---|---|
| Integration + isolation (`npm run test:integration`) | ≈ 48 s |
| All projects with coverage (`npm run test:coverage`) | ≈ 47 s |
| `npm run cf:build` | ≈ 2 min |
| E2E, full suite, desktop + phone, `--workers=2` | **3.9 min**: 116 passed, 20 skipped by design, 0 failed |
| E2E, default 5 workers, before the final fixes | 4.5–6.9 min, with failures from the local queue (below) |

The e2e suite runs all journeys against one local workerd process. That
process also runs the queue consumer, one batch at a time, so the
queue-heavy journeys (two 11-file imports, the periods close, the inbox demo)
compete for one CPU. At the default 5 workers on a loaded machine, a match job took up to 10 s and a batch up to 50 s; the
11-file import then missed its 120 s timeout, and requests that waited
2.5–5 s answered 500 (most likely Prisma's 2 s `maxWait` or the 5 s
transaction timeout; the uploader retried them, but no log line recorded
the cause — see the observability follow-up in the M9 report). On Cloudflare
the consumer runs in its own isolates; this is a property of the local setup,
measured here so nobody mistakes it for the production path.

## M9 fix pass — 2026-12-15 (local)

Same laptop and setup as above, shared with other applications (load average
9–12 throughout). Measured on the final `feat/build` after the QA, security
and design fix pass; nothing on Neon or the deployed preview yet.

| Measure | Result |
|---|---|
| Worker bundle (`check:worker-size`) | **6,636 KiB gzip** of the 7,168 KiB budget (ADR 0020), 26,718 KiB raw (+34 KiB gzip since 2026-12-10: quotas, templates settings, theme, inbox and deadline fixes) |
| `check:client-bundle` | clean: 65 files, 18 server-only markers |
| `check:parser-bundle` | parser worker 136.7 KB gzip in 1 chunk (budget 300 KB) |
| First-load JS (`budgets.spec.ts`, ceiling 160 KiB) | `/` 141.0 · `/sign-in` 148.7 · `/sign-up` 150.5 · `/reset-password` 147.1 · `/invite` 149.4 · `/app/new` 144.5 KiB |
| Coverage, all projects | 91.61 % statements, 82.22 % branches, 93.86 % functions, 91.65 % lines |

### Test suites

| Suite | Result | Time |
|---|---|---|
| `npm test` (unit + component) | 80 files, 788 passed | 13 s |
| `npm run test:integration` (incl. isolation) | 59 files, 817 passed | 24 s |
| `npm run test:qa` (`kmen_qa`) | 9 files, 133 passed | 13 s |
| `npm run test:coverage` | 139 files, 1,605 passed | 43 s |
| E2E, desktop + phone, `--workers=2` | 123 passed, 23 skipped by design, 0 failed | **4.6 min** |

The local-queue contention described above is unchanged: in two of four full
e2e runs that day one 11-file import (the phone inbox journey, then the
statement import) did not finish matching inside its 240 s / 120 s window
while another import journey ran beside it; alone, the same import matched in
about 35 s (11 jobs of 1.3–5.8 s). A coverage run on the loaded machine once
hit Prisma's 2 s `maxWait` (P2028) in an isolation test; the rerun was green.

## Re-check fix pass — 2026-12-15 (local)

### Bytes per statement line (SEC-25, ADR 0022)

A scratch database migrated to the current schema (Postgres 18, Docker),
20,000 lines inserted per case, `pg_total_relation_size('statement_lines')`
(heap, TOAST and all eight indexes) before and after:

| Case | Bytes per line |
|---|---|
| Typical: a matched line as the demo seed writes it (12-character number, 20-character name, 8 raw cells, match reason) | **1,359** |
| Largest the chunk schema accepts: 60-character number and key, 200-character name, 100-character product, 40-character vehicle, 2 × 1,000 incompressible raw characters | **4,355** |

The quotas use 1,360 B (typical) and 4,400 B (worst case, the guard's
reservation per declared line). The independent re-check measured 1,165 B
and ≈ 4,400 B the same way with a leaner typical row.

### Final verification of the fix pass (`712f2dd`, local)

| Check | Result |
|---|---|
| Worker bundle (`check:worker-size`) | **6,650 KiB gzip** of the 7,168 KiB budget (ADR 0020), 26,766 KiB raw (+14 KiB gzip since the re-check: missed renewals, tooltip, quota and sign-in changes) |
| Parser worker (`check:parser-bundle`) | 136.7 KB gzip in 1 chunk (budget 300 KB) |
| Client bundles (`check:client-bundle`) | 65 files, 18 markers, clean |
| Entry pages first-load JS (`budgets.spec.ts`) | all five ≤ 160 KiB gzip |
| Parse ≈ 50,000 rows in the worker (`import.spec.ts`) | within 3 s, no long task on the main thread |
| Tests | unit + component 80 files / 799; integration + isolation 63 / 837; QA 16 / 188; all projects with coverage 143 / 1,636 (lines 91.6 %); e2e 125 passed, 25 skipped by profile (desktop + phone, `--workers=2`) |
| Contrast (`design:contrast`) | 126 checks, 0 failures |

On a machine with load average ≈ 12 (other projects running), two of four
integration runs had one file fail with Prisma's
`Unable to start a transaction in the given time` (2 s `maxWait`) or a 30 s
hook timeout; the same files pass alone and the full run passed twice.

## Preview deploy — 2026-12-17

The first deploys of `kmen-preview` ran from `deploy-preview.yml`: run
50031383345 (`d4ea119`) and run 50034764248 (`2108844`, Version ID
`77ac677f`). Both passed migrate (no pending migrations, 25 applied),
the invariants on Neon `preview`, the deploy and the smoke step:
`{"ok":true,"db":"up"}` on the deep health check.

Client: a laptop on a home connection in CZ, against
`https://kmen-preview.bohdan-herman.workers.dev`. TTFB is time to the first
response byte. The routes measured are the public ones: no session was
available (see below).

### Warm TTFB on a reused connection (Node `fetch`, keep-alive, 20 requests after one warm-up)

| Route | Deploy | min | p50 | p75 | p95 | max |
|---|---|---|---|---|---|---|
| `/` (landing, dynamic) | `d4ea119` | 49 | 70 | 82 | 92 | 100 ms |
| `/` | `2108844` | 30 | 51 | 56 | 62 | 66 ms |
| `/sign-in` | `d4ea119` | 75 | 93 | 108 | 584 | 977 ms |
| `/sign-in` | `2108844` | 52 | 59 | 78 | 813 | 1,307 ms |
| `/api/health` (public, no DB) | `d4ea119` | 38 | 45 | 50 | 66 | 78 ms |
| `/api/health` | `2108844` | 23 | 26 | 32 | 67 | 113 ms |

### TTFB on a new connection per request (`curl`, 30 requests 0.3 s apart, two samples)

Each request does its own TCP and TLS handshake (TLS done at about 55–75 ms).

| Route | p50 | p75 | p95 | max | > 500 ms |
|---|---|---|---|---|---|
| `/` | 156–181 | 570–817 | 1,416–1,538 | 2,069 ms | 8–10 of 30 |
| `/sign-in` | 184–199 | 302–337 | 491–910 | 1,038 ms | 1–4 of 30 |
| `/api/health` | 115–166 | 143–211 | 213–499 | 753 ms | 1 of 30 |

The slow tail comes with new connections; reused connections do not show it.
The likely cause is requests that land on a Worker isolate that has not
started yet: it must load the 6.6 MiB gzip bundle and compile the Prisma
wasm. This is consistent with the local first request after start, 366 ms
(M0 above). It has not been confirmed from Workers metrics. In this mode the p75 of `/`
is around the 600 ms app-route target (§11.1). The target is a p75 over real
traffic, so the check against it belongs to the Lighthouse and k6 runs on
this deploy.

### Cold probe after 7 min idle (12:00 CET, deploy `2108844`)

| Route | TTFB |
|---|---|
| `/` | 162 ms |
| `/sign-in` | 209 ms |
| `/api/health` (public) | 162 ms |

None of these routes queries the database. So the probe measures the isolate
only, not the Neon wake-up from scale-to-zero (5 min). The deep health check
does query the DB, but its token is replaced on every deploy, and the smoke
step does not record a time.

### Not measured yet: signed-in routes, Neon wake-up, sign-in CPU (M1.8)

All three need a session. The shared-demo buttons and sign-up need a
Turnstile token. In headless Chromium, Cloudflare's real widget shows its
interactive checkbox and does not issue a token. Completing a challenge
automatically is not something the tooling does. The next steps:

- measure these from a signed-in browser session (DevTools timing for the
  app routes and the first request after ≥ 6 min idle);
- read the sign-in CPU time from the Workers dashboard (*Metrics → CPU time*
  for `POST /api/auth/sign-in/email`) and compare it with the 300 ms budget.

