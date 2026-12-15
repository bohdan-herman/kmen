# 0022 — Storage quotas sized to the database plan

- Status: accepted (2026-12-15)
- Deciders: project author
- Amends: the tenant quotas of the M9 fix pass (SEC-01, migration
  `20261214130000_tenant_quotas`), architecture §11.3

## Context

Every tenant shares one Neon project; the Free plan holds 1 GB. When the
database is full Neon refuses writes for everyone. The first quotas bounded
the shared demo and sandboxes, but a standard organisation could hold
500,000 statement lines and a user could create five of them (security
re-check, SEC-25). Sign-up needs a Turnstile solve, not a verified e-mail,
so one account could fill the database in minutes.

Measured on Postgres 18 with the table's own indexes (docs/perf/baseline.md,
"Bytes per statement line"): a typical line ≈ 1,360 B, the largest line the
chunk schema accepts (2,048-character raw snapshot, 200-character names)
≈ 4,360 B. Lines dominate; policies, clients and exceptions grow with them
but are bounded by the same imports.

## Decision

Three layers, all in the database (triggers and a definer function), so no
code path can skip them. Every refusal is `QUOTA_EXCEEDED`.

| Layer | Limit | Typical | Worst case |
|---|---|---|---|
| Standard organisation | 1,000 live files · 200 MiB (R2) · 50,000 lines | ≈ 68 MB | ≈ 218 MB |
| One user | 3 standard organisations · 100,000 lines across them | ≈ 136 MB | ≈ 436 MB |
| Demo / sandbox | unchanged: 90,000 / 25,000 lines; one live sandbox per user, at most 3 created per day (SEC-27) | | |
| Everyone | a new import is refused while the database size plus the import's worst case (4,400 B × declared lines) would pass **80 %** of the plan | | |

- The global guard is what bounds the sum of all tenants, because the number
  of accounts is not bounded. The shared demo is exempt: its own quota bounds
  it and the nightly reset rebuilds it, so the public demo keeps working when
  the guard trips. The daily self-check keeps its alarm at 70 %.
- The plan size is `app.storage_plan_bytes()` (1 GiB), owned by the
  migration role. Local and CI databases replace it with 50 GiB after
  migrating (`scripts/db/local-storage-plan.sql`), because repeated e2e runs
  leave more data than a deployed database holds.
- A paid plan changes the plan function and the per-organisation numbers in
  one migration.

## Consequences

- One account can no longer exhaust the database; at worst it uses ≈ 44 % of
  the plan before its own quota refuses, and the global guard stops the sum
  of many accounts at 80 %.
- A real brokerage larger than ≈ 50,000 lines (≈ 9 months of the demo
  office's volume) needs a paid plan and a migration. That is the honest
  limit of the Free plan, not of the product.
- Lines that matching writes after an import is accepted are not re-checked;
  the guard's worst-case reservation (4,400 B per line) and the 20 %
  headroom cover imports already in flight.
