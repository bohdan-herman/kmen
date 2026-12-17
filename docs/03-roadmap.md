# Kmen — roadmap

> **Working mode from M2 (decided 2026-12-09).** Code phase M2–M8: per
> milestone only typecheck + lint; tests are written with the code but run in
> the verification phase (M9): full suite green, one design review across all
> screens with one fix pass, security pass, then PR/CI/merge, migrations to
> Neon, preview deploy, load test, README.

> Stage: ARCHITECT · 2026-12-08. Vertical slices, riskiest first. Each milestone
> fits one engineer session. Task ids (`M2.4`) are referenced by the threat
> model; tick boxes as work lands. "DoD" for every milestone: acceptance criteria
> met · typecheck, lint, unit, component, integration, e2e, OpenNext build green ·
> tests for new behaviour · every designed state built · axe clean · docs and
> `CLAUDE.md` updated · committed.

Order of risk: platform (OpenNext + Hyperdrive + RLS on Prisma) → browser
parsing and idempotent ingest → matching engine → inbox UX → book → ledger →
deadlines/demo → AI mapping suggestion → hardening.

---

## M0 — Scaffold, tooling, CI, local Postgres, preview deploy

**Goal:** a hello-world that proves the platform: Next.js 16 on Workers via
OpenNext, Prisma 7 through Hyperdrive to Neon with the RLS context, CI green.

- [x] M0.1 Verify current versions in official docs; scaffold Next.js ≥ 16.5,
      React 19, TypeScript strict (+ `noUncheckedIndexedAccess`), Tailwind 4;
      pin exact versions; commit the lockfile.
- [x] M0.2 `@opennextjs/cloudflare` ≥ 1.20.20; `worker.ts` custom entry (fetch +
      stub `queue` and `scheduled`); `wrangler.jsonc` from the draft;
      `initOpenNextCloudflareForDev()`.
- [x] M0.3 Tooling: ESLint flat config with import-boundary rules and a ban on
      `$queryRawUnsafe`/`$executeRawUnsafe`; Vitest; Playwright; size-limit;
      gitleaks; `npm audit --audit-level=high`; CodeQL workflow; Dependabot
      (ignore `prisma`/`@prisma/*` major 8); GitHub Actions with least-privilege
      `permissions:`; a CI check that no server-only module or secret name ends
      up in client bundles.
- [x] M0.4 `docker-compose.yml` with `postgres:18`; Prisma 7.10.x pinned
      (`npx prisma@7` everywhere); `prisma.config.ts`; first migration:
      extensions, schemas `auth`/`app`, roles `kmen_user`/`kmen_app` (from
      `db/rls.sql` §1–3), Better Auth tables, `profiles`, `organizations`,
      `memberships` with RLS; role timeouts; **CI invariant queries** (§11 of
      `db/rls.sql`) and a drift check.
- [x] M0.5 `src/server/env.ts` (zod), `src/server/db/client.ts` (PrismaClient per
      request, `@prisma/adapter-pg`, `maxUses: 1`), `src/server/db/tx.ts`
      (`withUserTx`), `src/server/log.ts`, `/api/health`.
- [x] M0.6 `proxy.ts`: CSP with nonce, security headers, cookie-presence redirect;
      `Origin` check helper for route handlers. **Verify `proxy.ts` on a real
      OpenNext preview**; if it fails, move the same code to `middleware.ts` and
      record it in ADR 0002.
- [ ] M0.7 **(needs user accounts)** Deploy to `kmen-preview` with Neon branch
      `preview` through Hyperdrive (caching disabled — verify with
      `wrangler hyperdrive get`); record warm TTFB and cold-start TTFB in
      `docs/perf/baseline.md`. **Blocked on the owner** (Neon branch + roles,
      Hyperdrive/R2/Queues, GitHub secrets); the workflow
      `deploy-preview.yml` is ready. Progress (2026-12-08): Neon branch `preview`
      exists with the init migration applied; Hyperdrive `kmen-preview` exists
      (caching disabled) and its id is in `wrangler.jsonc`. Progress
      (2026-12-17): deployed from `deploy-preview.yml` (smoke green, deep
      health `db: up`); warm and cold TTFB of the public routes are in
      `docs/perf/baseline.md`. The signed-in routes and the Neon wake-up are
      still to be measured: both need a session behind Turnstile.
- [x] M0.8 Fill `CLAUDE.md` commands; `.env.example`, `.dev.vars.example`
      (the tooling env file is `.env.db.example`: Next/OpenNext/Wrangler bundle `.env`).

**Acceptance:** `/api/health` on the preview URL returns `db: up` through
Hyperdrive; `kmen_app` without context gets `permission denied` on
`organizations` (integration test); CI green on a PR.

**Status (2026-12-08):** done locally — `/api/health` returns `db: up` in
workerd through the Hyperdrive binding (local connection string) as
`kmen_app` → `kmen_user`; the `permission denied` integration test, invariant
SQL, isolation specs for the three M0 tables, drift check, OpenNext build and
e2e on desktop + phone are green. **Blocked on the owner:** the preview deploy
(M0.7) and "CI green on a PR" (needs a push). Notes for M0.3: `size-limit`
was replaced by a Playwright first-load-JS budget per route (Next.js 16 no
longer reports per-route sizes) and a Worker bundle budget
(`scripts/check-worker-size.mjs`); `size-limit` returns for the parser worker
chunk in M2.7. The landing's 120 KiB JS target was below the framework floor
(133 KiB before app code; landing measured at 152.5 KiB, `docs/perf/baseline.md`);
decided 2026-12-08: a 160 KiB ceiling for the landing and sign-in, enforced in
CI (architecture §11.1).

**Tests:** env schema unit tests; integration test for `withUserTx` (context set,
reset after commit, two interleaved users on one pool); invariant SQL in CI.
**Closes:** T-DB-01, T-DB-02, T-DB-03, T-DB-04 (base), T-DB-08 (base), T-DB-09,
T-DB-10, T-SC-01…04, T-AZ-01 (base), T-OUT-03 (base), T-IN-03 (helper).
**Perf checks:** baseline TTFB warm/cold recorded; OpenNext bundle size noted.

## M1 — Authentication, organisations, tenant isolation foundation

**Goal:** people can sign up, get an organisation, invite colleagues; every
domain table exists with RLS, and the isolation suite proves it.

- [x] M1.1 Better Auth ≥ 1.7.30 pinned; per-request factory with the request's
      Prisma client; email + password; cookie settings; `cf-connecting-ip`;
      rate limits with database storage; no cookie cache.
- [x] M1.2 Turnstile captcha plugin on sign-up (siteverify); `RL_AUTH` per IP.
- [x] M1.3 Sign-up, sign-in, sign-out pages with all states; profile trigger;
      `createOrganization` (via `app.create_organization`); org switcher;
      `/app/[orgId]` layout with `getRequestContext()` + `requireMembership()`
      (404 on non-membership).
- [x] M1.4 Invitations: create (owner), copy link, accept, expire; members page
      (change role, remove; last-owner guard).
- [x] M1.5 Migrate **all remaining tables** from `db/schema.draft.prisma` (moved into `prisma/schema.prisma`) with
      their RLS policies, grants, same-org triggers, period lock, append-only,
      check constraints, `legal_rules` seed rows (ADR 0013); delete
      `db/rls.sql` and `db/schema.draft.prisma`; test "delete organisation" end to end.
- [x] M1.6 **Tenant-isolation suite**: fixtures with two orgs, an owner, a
      manager, two advisors; for every table × operation × role, assert
      visibility and write rules through server actions/routes **and** through
      raw SQL as `kmen_app` with the attacker's context.
- [x] M1.7 `audit_events` writer; error codes → HTTP/UI mapping; log allowlist.
- [ ] M1.8 Measure sign-up/sign-in CPU on preview; if > 300 ms, implement the
      `password.hash/verify` fallback (ADR 0006).
- [x] M1.9 Demo guards (`profiles.is_demo`: no password change, no org delete).

**Status (2026-12-08):** done locally except M1.8 on the preview.
US-01 and US-02 pass end to end on desktop and phone against workerd;
isolation specs exist for all 26 tables (each role × read/update/delete/insert,
plus a catalog sweep of every org-scoped table), data-layer and action tests
attack with forged contexts. M1.8: in local workerd, sign-in takes p50 70 ms
wall (scrypt runs natively through `node:crypto`, which Better Auth selects on
workerd — the ADR 0006 fallback is already what ships); the CPU measurement on
the preview waits for the first deploy. Deviations: sign-up also asks for the
user's name and the brokerage name; the sample-brokerage and add-insurer
actions of the first-run overview are disabled with the reason until M7/M5.

**Added 2026-12-09 (written; tests run in the verification phase):**
owner-issued password reset links (ADR 0017, migration
`20261209071420_password_reset_links`; T-AUTH-06/07), the optional
invitation label *Pro koho* (migration `20261209071350_invitation_label`),
and entry pages without next-intl's client runtime (ADR 0016 update).

**Acceptance:** US-01, US-02; isolation suite green for all tables.
**Tests:** component tests for auth forms (validation, errors, pending); e2e
sign-up → org → invite → accept as advisor (desktop + phone); isolation suite.
**Closes:** T-AUTH-01…07, T-AZ-01…03, T-DB-04…06, T-DB-08, T-OUT-01, T-R-01
(base), T-PRIV-01, T-PRIV-03, T-DEMO-01.
**Perf checks:** sign-in p95 ≤ 600 ms and CPU ≤ 300 ms on preview; auth pages
JS ≤ 160 KiB (ceiling, architecture §11.1).

## M2 — Statement import pipeline (signature: parsing in a Web Worker)

**Goal:** a manager drops insurer statements, sees a validated preview, and the
rows land in Postgres idempotently with the original file in R2.

- [x] M2.1 Seed generator core (`scripts/seed`): fictional insurers, the 11
      statement formats of [docs/04](04-domain-and-seed-data.md), edge-case
      fixtures (empty, BOM-less 1250, zip bomb, formula cells, 200k rows),
      generated in CI from a fixed seed.
- [x] M2.2 Isomorphic parser (`features/imports/parser`): encoding detection,
      SheetJS CE 0.20.3 from the official CDN tarball (integrity pinned), Papa
      Parse ≥ 5.7.1, header locator + merged-header fill, `MappingSpec` zod,
      Czech number/date/sign parsers, synonym dictionary for auto-mapping,
      zip-bomb/size/row guards; Node contract test.
- [x] M2.3 `parser.worker.ts` + typed message protocol + 30 s watchdog +
      transferable buffers.
- [x] M2.4 Statement library grid (insurer × month, states), `POST /api/statements`,
      `PUT …/content` (size, magic bytes, streamed SHA-256, R2 `put` with
      integrity), `GET /api/files/{id}` (attachment, nosniff), discard.
- [x] M2.5 Import UI: multi-file dropzone, insurer/template detection, preview
      grid with row errors, mapper for unseen layouts (save as template),
      progress per file; all states designed.
- [x] M2.6 Ingest API: create import (idempotency key), chunk endpoint (zod,
      recompute `policy_key`, `ON CONFLICT DO NOTHING`, `import_chunks`), complete
      (counts + totals under row lock), resume after reload; `RL_INGEST`.
- [x] M2.7 Parse benchmark + main-thread long-task check + worker bundle budget
      in CI.

**Status 2026-12-09 (written; tests run in the verification phase):**
all seven tasks are implemented with their tests (unit, component,
integration, e2e); only typecheck and lint have run. Migration
`20261209075115_import_pipeline` adds `skipped_row_count` and three range
checks. Decisions and deviations:
- Imports stop at `received`; `complete` answers `200` with the counts (the
  `202 {jobId}` of §9.1 arrives with the matching job in M3).
- Body-less routes take the organisation as `?orgId=`; JSON bodies carry
  `orgId`. File ids are random UUID v4 (they are also the R2 key).
- The policy-key normaliser lives in `src/shared/policy-key.ts` (the parser in
  the worker and the server both need it), not in `features/matching`.
- The content hash is computed on the buffered body (≤ 15 MiB), not streamed.
- The library's "open import" link, the sample brokerage, "add insurer" and
  the AI mapping suggestion wait for M3, M7, M5 and M8; without insurers the
  library explains what comes first. The mapper on phones scrolls
  horizontally instead of the one-column mode.
- e2e journeys seed insurers and templates with the owner URL (no insurer
  screen before M5).

**Acceptance:** US-10, US-11 (up to "received"), US-12; any chunk replayed N
times leaves the same rows; a tampered row (bad key, out-of-range `lineNo`) is
rejected with a typed error.
**Tests:** property tests (fast-check) for number/date/sign parsing and encoding
detection; fixture tests for all 11 layouts; component tests for the mapper;
integration tests for ingest idempotency and totals; e2e import of 11 files.
**Closes:** T-IN-01, T-IN-02, T-IN-10…12, T-FILE-01…03, T-PRIV-02.
**Perf checks:** 50k rows parsed ≤ 3.0 s in CI; no main-thread task > 50 ms;
worker chunk ≤ 300 KB gzip; import route JS ≤ 210 KB; chunk ingest p95 ≤ 1 s
(local), DB insert ≤ 250 ms per 2,000 rows (`EXPLAIN ANALYZE`).

## M3 — Matching engine and background jobs

**Goal:** imports are matched automatically and explainably; jobs are
idempotent; the demo organisation can be generated.

- [x] M3.1 Queue consumer router; `job_runs` claim/heartbeat/finish; DLQ;
      producer helper; stale-job sweep (Cron stub).
- [x] M3.2 Canonical key + normalisation DSL (shared); rules settings page
      (list, reorder, disable); `insurers.rules_version`.
- [x] M3.3 Matching run (ADR 0009 steps 1–8) with `match_reason`/`detail`;
      expected amounts from agreements; clawback methods incl. `zdpz_50_pro_rata`;
      SQL twins of rounding/proration tested against TypeScript.
- [x] M3.4 Rule suggester for `unknown_policy` groups.
- [x] M3.5 `GET /api/imports/{id}` with `ETag`; import summary UI with polling.
- [x] M3.6 `features/legal`: rules access by code/date, notice deadline and
      send-by (Czech holidays incl. Easter), used by policies and deadlines.
- [x] M3.7 Demo generation job: book + 12 months history through the ingestion
      service and matching; waiting month as real files in R2; manifest.

Code done 2026-12-09 on `feat/m3-matching`; tests written, not yet run (M9).
Migration `20261209083026_matching_engine` (commission SQL functions,
`job_runs.subject_id`, rule position ≥ 1). Decisions and deviations
([ADR 0018](adr/0018-matching-details-and-demo-seed.md)):
- Rule suggestions run before name suggestions; duplicates before amount
  checks; amount and clawback checks cover automatic matches only; missing
  payments skip policies with a pending suggestion.
- The import summary pages lines (100, keyset) instead of a virtualised grid;
  it is for managers only until the period views. Its success state has no
  "Otevřít výjimky" link until the inbox (M4).
- The rules page lists, reorders and switches rules; new rules come from the
  inbox ("make it a rule", M4).
- The demo job (`seed_sandbox`) runs in stages; `queueDemoSeed()` starts it
  (sandbox creation and its progress UI are M7.3). History periods stay open
  until period close exists (M6). The book has ≈ 7,100 policies with a
  monthly-heavier frequency mix than docs/04 lists, so ≈ 7,000 policies give
  the manifest's 5,712 lines.
- Send-by uses a fixed 5 working days (`DEFAULT_SEND_BY_WORKING_DAYS`); a
  per-organisation setting is not built.

**Acceptance:** US-20; re-running matching on the same import yields identical
results and no duplicate exceptions; the seed manifest for the waiting month
shows 5,712 lines, 96.9 % matched, 247 exceptions in 7 groups and 37 missing
payments worth CZK 41,200 ([docs/04 §3](04-domain-and-seed-data.md)).
**Tests:** unit (DSL, suggester, legal dates — property tests: deadline is
always 42 days before the period end, send-by is a working day); integration
(matching on fixtures, idempotency, redelivery); job tests with a fake queue.
**Closes:** T-IN-04, T-JOB-01…03, T-DB-09 (matching SQL).
**Perf checks:** matching ≤ 5 s DB time per 10k lines; enqueue → ready ≤ 8 s
for 10k lines on preview.

## M4 — Exceptions inbox

**Goal:** the hero screen: grouped exceptions, keyboard triage, bulk actions with
honest optimistic UI, "make it a rule", claim list.

- [x] M4.1 Queries: group counts, keyset list, filters; split view with
      explanation sentences, source row, candidate policy.
- [x] M4.2 Keyboard model (`j/k/x/e/a/s/?`, `/`), selection (shift-range,
      select-all-in-group), bulk bar, APG-conformant semantics, live-region
      announcements.
- [x] M4.3 `resolveExceptions` / `assignExceptions` / `snoozeExceptions` with
      per-row versions; `useOptimistic` + rollback of exactly the conflicting
      rows; undo toast.
- [x] M4.4 "Make it a rule" (preview count → create → rematch job → refresh).
- [x] M4.5 Confirm suggested matches in bulk; manual match with policy search.
- [x] M4.6 Claim list CSV export (formula-safe, audited).
- [x] M4.7 Empty (inbox zero), loading, error, partial states; phone layout
      (list → detail).

Code done 2026-12-09 on `feat/m4-inbox`; tests written, not yet run (M9). No
schema change. Decisions and deviations:
- No virtualisation (TanStack is not a dependency): each group renders its
  first 9 rows and loads 200 more per "Zobrazit všech N" (keyset on `id`);
  "select the group" selects the loaded rows. The draggable split divider and
  the phone's sticky decision row are not built (decisions sit in the detail).
- "Make it a rule" takes the rule from the group's stored suggestion and lets
  the re-match job clear the group (it deletes and recomputes open
  exceptions); the UI shows "Přepárovávám…" and refreshes until the group is
  gone. The claim list is the exceptions resolved as `claim_raised`, exported
  per insurer and period from the toolbar; the CSV header is Czech.
- Digits `1–5` work inside the `e` dialog (1 = match by hand for one line).
- Inbox zero links "Uzavřít {month}" to `/periods` (M6).

**Acceptance:** US-21…25; demo script steps 0:35–1:10 pass as an e2e test with
the manifest's counters: 247 → 107 after the rule, → 70 after the claim list,
→ 68 after two keyboard resolutions (5 groups left).
**Tests:** component tests (keyboard, selection, optimistic rollback);
integration (version conflicts, assignee permissions); e2e on desktop and phone;
axe; visual snapshot.
**Closes:** T-IN-05 (exceptions), T-OUT-02 (claims), T-R-01 (exports).
**Perf checks:** inbox page DB ≤ 15 ms, group counts ≤ 30 ms; select-all 1,000
+ bulk action INP ≤ 100 ms (lab); bulk resolve 1,000 p95 ≤ 800 ms; inbox JS
≤ 190 KB.

## M5 — Book of business and clients

**Goal:** a fast, editable 7,000-row table with validated forms.

- [x] M5.1 Grid on TanStack Table v9 + Virtual: server sort/filter, keyset with
      HMAC cursor, total count, column chooser, saved views (private/shared).
- [x] M5.2 Policy form (cross-field rules, Czech number input), create/edit,
      inline edit (premium, advisor) with version conflict UI; notice deadline
      and send-by recomputed.
- [x] M5.3 Clients list/detail, trigram search, IČO checksum validator.
- [x] M5.4 Bulk "assign advisor" (managers).
- [ ] M5.5 *(first to cut if late)* Book CSV import through the parser with a row error report.
      **Cut (2026-12-09)** — the user's decision; US-33 stays out of the MVP.
- [x] M5.6 Advisor experience: own book only; phone layout as cards.

**Acceptance:** US-30…32 (US-33 if M5.5 lands); an advisor cannot reassign a
policy (UI and RLS).
**Tests:** unit (form schemas, cursor signing); component (grid selection,
inline edit conflict); integration (filters × RLS); e2e (filter, save view, edit
inline, phone cards).
**Closes:** T-IN-05 (policies), T-DOS-01, T-DB-05 (book UI path).
**Perf checks:** book page DB ≤ 25 ms; filter response p95 ≤ 300 ms (demo);
≤ 60 DOM rows; no long task > 50 ms while scrolling 7,000 rows; book JS ≤ 200 KB.
**Status (code phase):** written with tests (unit, component, integration, e2e);
typecheck and lint green; tests and perf checks run in M9.

## M6 — Ledger: periods, payouts, adjustments

**Goal:** close the month into immutable payouts.

- [x] M6.1 Periods list and detail (summary, per-advisor preview); close flow
      with write-off option; snapshots; period-lock tests.
- [x] M6.2 Adjustments (open period, reference snapshot); effective-dated advisor
      splits in settings.
- [x] M6.3 Advisor payouts view with drill-down to lines (desktop + phone).
- [x] M6.4 Payout CSV export (formula-safe, audited).

Code done 2026-12-09 on `feat/m6-ledger`; tests written, not yet run (M9).
Decisions and deviations:
- Payout = round((commission + clawbacks) × split) + adjustments: adjustments
  are payout corrections and are not split again; the house book has split 0.
  Only matched lines count, by the advisor recorded at match time.
- Close order: only the oldest open period closes, and not while statements
  are still being matched. A period row is created with the first import of
  its month (`createImport`).
- Adding an adjustment bumps the period's version under its row lock, so a
  close prepared on older totals is a version conflict.
- Splits settings (`/settings/splits`) has no screen spec; built as the
  simplest table + form. Splits never start inside a closed period.
- The demo seed got a 15th stage, `close`, which closes the history months
  (writing off leftovers) once their matching jobs are done (retries until
  then).
- Payouts view: server-rendered two-pane (months / lines by insurer), up to
  3,000 lines per month without virtualisation; no offline cache.

**Acceptance:** US-40…42; editing a closed period's line fails at the database.
**Tests:** property test: recomputing payouts from lines + adjustments equals the
snapshot; integration (close under concurrent edit → version conflict);
e2e close period.
**Closes:** T-DB-07, T-R-01, T-OUT-02 (payouts).
**Perf checks:** close period for 6,000 lines ≤ 2 s; payouts view DB ≤ 30 ms.

## M7 — Deadlines, demo account and sandboxes

**Goal:** the deadlines screen, a living demo, and self-serve sandboxes.

- [x] M7.1 Deadlines query (renewal windows, statements overdue, clawbacks
      expected, payout day) + `deadline_actions` (assign, done, snooze, note),
      grouped by week; filters; phone layout.
- [x] M7.2 Cron handlers: daily roll-over per org as owner (maintenance
      discovery), stale jobs, discarded files, expired invitations/sessions,
      self-check; nightly demo reset; monthly demo regeneration; org-deletion
      file cleanup.
- [x] M7.3 Demo manager + demo advisor accounts with a sign-in panel and a
      "shared, reset nightly" banner; sandbox creation (cap 25, 7-day expiry,
      progress UI).
- [x] M7.4 Overview page (statements waiting, open exceptions, deadlines this
      week, missing commission found) with designed empty states.
- [x] M7.5 Legal rule display with sources and "not legal advice".

**Status (code phase):** M7.1 and M7.5 written with tests (unit grouping and
snooze, component, integration with RLS, e2e advisor on a phone); deadlines are
computed per request and only actions are stored. Clawbacks are expected 60 days
after a non-expiry end when no clawback line has arrived; statements count as
overdue three days after the insurer's day, as in the statement library.
M7.2–M7.4 written with tests (unit: scheduled runner, roll-over dates, next
step, deadline summary, demo sign-in; integration: maintenance discovery and
tasks, sandboxes and the cap, demo reset and its guards, overview figures;
e2e: demo sign-in, first-run overview). Two Cron triggers instead of three: the
nightly reset rebuilds the demo relative to the current month, so the monthly
regeneration is gone; deleted organisations' files go with a nightly R2 sweep
instead of a job (ADR 0019).

**Acceptance:** US-03, US-04, US-50, US-51; Cron handlers tested locally via
`/cdn-cgi/local/scheduled`.
**Tests:** unit (deadline grouping, snooze rules); integration (roll-over as
owner; maintenance functions return ids only); e2e advisor on phone sees only own
deadlines.
**Closes:** T-AUTH-02 (sandbox cap), T-FILE-04, T-JOB-04, T-DOS-02, T-DEMO-01…03.
**Perf checks:** renewal-window list DB ≤ 20 ms; sandbox seed ≤ 60 s; overview
LCP ≤ 2.5 s mobile lab.

## M8 — AI mapping suggestion (`claude-haiku-5-5`, cap USD 10/month)

In scope (decided 2026-12-08); the last feature milestone before hardening and
the next to cut after M5.5 if time runs out.

**Goal:** "Suggest mapping" for unseen layouts, safely and within budget.

- [x] M8.1 Invoke the `claude-api` skill first. Browser-side masking; route with
      zod; `@anthropic-ai/sdk` via AI Gateway (authenticated); structured output
      with the `MappingSpec` schema; refusal handling; `ai_usage`; RL_AI;
      per-org daily and global monthly caps; feature flag.
- [ ] M8.2 Tests with a mocked SDK (success, refusal, max_tokens, 429, timeout);
      prompt-injection fixture; payload test proving no unmasked text leaves the
      browser; golden-set eval over the 11 layouts + `UNSEEN_LAYOUT.xlsx` (runs
      only when the user asks — costs money).

**Status (code phase):** M8.1 written; M8.2 tests written with a mocked SDK
and a fake model (success, refusal, max_tokens retry, 429, timeout, injection
fixture, masked payload). The golden-set eval is not built: it calls Claude and
costs money, so its inputs, grading and budget wait for the user's go-ahead.
Locally and in e2e `AI_PROVIDER=fake` answers deterministically; production
refuses the fake and requires the authenticated AI Gateway.

**Acceptance:** US-13; budget exhaustion disables the button with an explanation.
**Closes:** T-AI-01…06.
**Perf checks:** suggestion p95 ≤ 5 s; ≤ USD 0.005 per call recorded in `ai_usage`.

## M9 — Hardening, measurement and launch

**Goal:** prove it: security, load, accessibility, performance — and a README
whose claims are backed by measured numbers.

- [ ] M9.1 Security pass: ASVS L2 checklist in `docs/security/checklist.md`
      mapping every threat-model item to code/tests; CSP enforced; header tests;
      dependency review; suggest `/security-review` and `/code-review` to the user.
- [ ] M9.2 **(user's OK)** k6 load test against preview + `loadtest` Neon branch
      (§11.2 of the architecture); tune; `EXPLAIN (ANALYZE, BUFFERS)` for every
      hot query in `docs/perf/queries.md`; results in `docs/perf/load-test.md`.
- [ ] M9.3 Accessibility audit: axe on every page, manual keyboard and screen
      reader pass on inbox, grid, mapper, deadlines; fix.
- [ ] M9.4 Lighthouse CI budgets enforced on preview; field web-vitals beacon
      summarised.
- [ ] M9.5 **(user's OK)** Production deploy; demo regenerated; README with hero
      GIF, live demo link + demo accounts, architecture diagram, key decisions
      (ADR links), security and performance sections with **measured** numbers,
      setup in ≤ 5 commands, tests, "How this was built" (agent pipeline and
      human gates), "How this maps to AWS", what's next.
- [ ] M9.6 Final docs pass: ADR statuses, architecture deltas, `CLAUDE.md`.

**Acceptance:** all CWV, JS, API, DB and load-test thresholds of architecture
§11 met or documented with the measured value and a reason.
**Closes:** remaining items; residual risks documented.
**Perf checks:** the whole §11 table.
