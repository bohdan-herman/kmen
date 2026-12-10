# ADR 0019 — The demo reset and the Cron maintenance tasks

- Status: accepted (2026-12-10, M7) — amends [ADR 0011](0011-background-jobs-queues-and-cron.md)
  (Cron table, job types) and [ADR 0006](0006-authentication-better-auth.md) (demo accounts)
- Date: 2026-12-10

## Context

ADR 0011 planned three Cron triggers and two jobs for the demo and clean-up:
`reset_demo` and `delete_org_files` jobs, and a monthly regeneration of the
demo on the 1st. Building them (roadmap M7.2–M7.3) showed that:

- Deleting the shared demo is refused by RLS to every user (T-DEMO-01: the
  delete policy on `organizations` excludes `kind = 'demo'`), so no job acting
  as a user can reset it.
- A `delete_org_files` job queued when an organisation is deleted loses its
  `job_runs` row in the same cascade, and the job's actor no longer has a
  membership to act under.
- The seed job (`seed_sandbox`, ADR 0018) already builds the demo brokerage
  relative to a waiting month; rebuilding it every night from the current
  month makes a separate monthly regeneration redundant.
- The maintenance discovery functions returned `organizations.created_by_id`
  as the owner to act as; that person may have left the organisation.

## Decision

- **Two Cron triggers (UTC).** `15 1 * * *` runs the daily maintenance tasks;
  `30 1 * * *` runs the demo reset, the sandbox expiry and the orphaned-files
  sweep. The monthly `0 2 1 * *` trigger is removed: the nightly reset on the
  1st already moves the demo to the new month.
- **Tasks, not jobs.** `worker.ts` registers a list of tasks per trigger
  (`createScheduledHandler`); each task runs on its own, and each organisation
  within a task too. A failure is logged with ids only, the rest still run,
  and the invocation fails afterwards so Workers Logs shows it. Discovery is
  done by the login role through `app.maintenance_*()` (ids only); every write
  happens per organisation as its **current owner** (`app.org_owner()`: the
  earliest owner membership) under RLS.
- **Daily:** stale jobs re-enqueued; policy roll-over (indefinite and
  auto-renewing policies whose period ended move to the next one; notice
  deadline and send-by recomputed from the rule in force, `version` bumped);
  discarded statement files purged 7 days after discarding (R2 first, then
  `statement_files.purged_at`, so a failed delete is retried and no object
  is left without a row); expired unaccepted invitations deleted; expired
  Better Auth sessions, verifications and rate-limit counters deleted; a
  self-check that logs an `ERROR` for dead jobs in the last 24 h and jobs
  without a heartbeat for an hour.
- **Nightly demo reset.** The task upserts the two demo accounts
  (`petra@example.com` manager, `tomas@example.com` advisor) with the password
  from the Worker secret `DEMO_ACCOUNT_PASSWORD`, then calls
  `app.demo_reset()` — a `SECURITY DEFINER` function executable by `kmen_app`
  only — which deletes every demo organisation, marks both profiles
  `is_demo`, and creates an empty demo organisation owned by the manager with
  the house advisor *Petra Dvořáková* and the advisor *Tomáš Krejčí* bound to
  the two accounts, plus the current month's open period. The task then queues
  the ordinary `seed_sandbox` job as the demo manager with last month (Prague)
  as the waiting month; the seed reuses the two advisors by name. The
  function refuses to make an account of a real organisation a demo account,
  and serialises concurrent resets with an advisory lock. Without the secret
  the task is skipped with a warning.
- **The demo stays the demo.** Demo accounts may not create organisations or
  sandboxes, nor accept invitations (`DEMO_LOCKED`); nobody may invite,
  revoke, change roles or remove members in the demo organisation; sign-up
  answers the demo addresses like any taken address; the password cannot be
  changed (already in M1.9).
- **Demo sign-in without a visible password.** The sign-in page's demo
  buttons are plain forms posting to `/api/demo/sign-in`, which signs in
  through Better Auth's own endpoint behind the same origin check and per-IP
  limit as the sign-in form, with the password from the secret. The password
  never reaches the browser, and the buttons work before JavaScript loads
  (ADR 0016's 160 KiB ceiling is untouched).
- **Files of deleted organisations** are removed by a nightly sweep: it lists
  the `org/` prefixes in R2, asks `app.maintenance_existing_orgs()` which
  still exist, and deletes the prefixes of the others. It covers
  organisations deleted by their owner and expired sandboxes alike.
- **Sandboxes** are created by a server action (`app.create_organization(…,
  'sandbox')`, cap 25 live, 7-day expiry) that queues the same seed job; the
  overview polls the job's progress. Expired sandboxes are deleted as their
  owner by the nightly task, before the sweep.
- The job types `reset_demo` and `delete_org_files` stay in the `job_type`
  enum (removing an enum value needs a table rewrite) but nothing queues them.

## Consequences

Good: one code path builds every demo (sandbox and shared); the reset needs
no job a user could trigger; no cross-tenant write happens outside a single
audited definer function; R2 never keeps files of a deleted organisation for
more than a day.

Bad: the shared demo is unavailable for the minute the seed takes after
01:30 UTC (the sign-in panel then says *„Ukázka se obnovuje“*); deleted
organisations' files stay in R2 until the next night; the sweep lists every
organisation prefix nightly (cheap at this scale: one list call per 1,000
organisations).
