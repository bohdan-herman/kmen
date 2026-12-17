# 0020 — Worker bundle budget: 7 MiB gzip, one Worker

- Status: accepted (2026-12-10)
- Deciders: project author
- Supersedes: the 4 MiB gzip Worker budget in architecture §11.1

## Context

The verification phase measured the Worker at **6,602 KiB gzip**
(26,555 KiB raw): `worker.js` 3,730 KiB, the Prisma query-engine wasm twice
(2 × 1,115 KiB) and unused Open Graph assets (≈ 600 KiB). Removing the
duplicate wasm and the OG assets would leave ≈ 4,880 KiB — still above the
original 4 MiB target. Getting under 4 MiB needs a second Worker for the
queue consumer and Cron handlers.

The hard limit on Workers Paid is **10 MiB compressed** (64 MiB uncompressed)
([limits](https://developers.cloudflare.com/workers/platform/limits/#worker-size)).

## Options

1. Keep one Worker, raise the budget to 7 MiB gzip.
2. Remove the duplicate wasm and OG assets, budget 5 MiB.
3. Split jobs into a second Worker, keep 4 MiB.

## Decision

Option 1. One Worker stays simpler to deploy and reason about, the size is
well inside the platform limit, and the CI check keeps guarding against
regressions (for example a dev-tool wasm slipping into the trace). Removing
the duplicate Prisma wasm stays a cheap follow-up that only adds headroom.

## Consequences

- `scripts/check-worker-size.mjs` fails above 7 MiB gzip.
- Cold-start cost of the larger bundle is measured on preview
  (`docs/perf/baseline.md`, cold probe); if it breaks the 2.5 s cold-start
  target, revisit option 3.
- Headroom to the hard limit is ≈ 3.4 MiB.
