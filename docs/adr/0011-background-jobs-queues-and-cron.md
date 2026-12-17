# ADR 0011 — Background work: Cloudflare Queues and Cron Triggers; polling instead of realtime

- Status: accepted
- Date: 2026-12-08

## Context

Slow or periodic work: matching a statement file (seconds), re-matching after a
new rule, seeding a sandbox organisation, daily policy-period roll-over, nightly
demo reset, stale-job recovery, R2 clean-up. Neon's `pg_cron` "runs only while
the compute is active" and scale-to-zero cannot be disabled on Free
([pg_cron on Neon](https://neon.com/docs/extensions/pg_cron)), so scheduling must
live outside the database. Supabase Realtime is gone.

Facts verified on 2026-12-08 ([Queues limits](https://developers.cloudflare.com/queues/platform/limits/),
[Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/),
[Queues on Free](https://developers.cloudflare.com/changelog/post/2026-02-04-queues-free-plan/),
[Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)):
message ≤ 128 KB; consumer batch ≤ 100; retries ≤ 100 (default 3);
dead-letter queues supported; consumer wall time 15 min, CPU 30 s default
(5 min configurable on Paid); Paid includes 1M operations/month; Cron runs in
UTC, up to 1,000 triggers on Paid, local test path `/cdn-cgi/local/scheduled`.

## Decision

### Queues

- One queue per environment: `kmen-jobs` (+ `kmen-jobs-dlq`), consumed by the same
  Worker's `queue()` handler, `max_batch_size: 5`, `max_retries: 5`,
  exponential `retryDelay`.
- Message: `{ jobId, type, orgId, actorUserId, payload }` — ids only, never row
  data (128 KB limit and no PII in queue logs). Types: `match_import`,
  `rematch_insurer`, `seed_sandbox`, `reset_demo`, `delete_org_files`.
- `job_runs` table: `idempotency_key` unique, `status`, `attempts`,
  `heartbeat_at`, `last_error` (sanitised). The consumer claims a job with
  `UPDATE … SET status = 'running' … WHERE status IN ('queued','failed') RETURNING`;
  a second delivery of a running or succeeded job is acknowledged without work.
- Every job runs through `withUserTx` **as `actorUserId`** — RLS applies
  ([ADR 0004](0004-authorisation-rls-enforced-prisma.md)).
- Chunk ingestion is **not** queued: chunks exceed 128 KB and are written
  synchronously by the upload endpoint (idempotent).

### Cron Triggers (UTC)

| Schedule | Work |
|---|---|
| `15 1 * * *` | Roll policy periods past their end and recompute notice deadlines (per org, as the org owner); re-enqueue jobs with `heartbeat_at` older than 10 min; delete files of imports discarded > 7 days ago; delete expired invitations and sessions |
| `30 1 * * *` | Reset the demo organisation (enqueue `reset_demo`); delete sandbox organisations older than 7 days (enqueue `delete_org_files`, then delete as owner) |
| `0 2 1 * *` | Regenerate the demo organisation relative to the new month |

*Amended by [ADR 0019](0019-demo-reset-and-maintenance-tasks.md):* two
triggers; the demo reset is a definer function plus the ordinary seed job, the
monthly trigger and the `reset_demo` / `delete_org_files` jobs are dropped,
and a nightly sweep deletes the R2 files of organisations that no longer exist.

Cross-tenant discovery uses `app.maintenance_*()` functions that **return ids
only**; all writes happen as the owning user.

### Job status in the UI (no realtime in the MVP)

- The browser knows upload progress itself. After `complete`, it polls
  `GET /api/imports/{id}` (1 s, then 2 s, max 60 s; `ETag` → `304`), and shows
  matching progress from `job_runs`.
- Other users' changes (e.g. an advisor finishing a deadline) appear on
  navigation / `router.refresh()` and on window focus.

## Consequences

Good: no extra infrastructure; jobs are idempotent and observable; scheduling
does not keep Neon awake (one wake per job, seconds of CU).

Bad: no live multi-user updates; the import screen polls for up to a minute.

## Fallback / later

- Live updates: a Durable Object per organisation holding WebSocket connections,
  notified by the Worker after commits (hibernation API keeps it cheap).
- If Queues misbehave: run `match_import` inline in a `ctx.waitUntil()` with a
  status row (bounded by the request's wall time) — acceptable for files
  ≤ 5,000 lines.
