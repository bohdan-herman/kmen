# Security checklist

Maps every mitigation of the [threat model](threat-model.md) to the code that
implements it and the test that proves it. Target: OWASP ASVS 5.0 level 2
(full pass in M9.1). Status: **done** (implemented and tested), **base** (the
mechanism exists; later milestones extend it), **pending** (blocked on an
external step), **open** (later milestone).

## Closed or started in M0

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-DB-01 | `kmen_app` has no domain privileges and does not inherit `kmen_user`; a query outside `withUserTx` gets `permission denied` | `prisma/migrations/*_init` (A2, C5); `src/server/db/tx.ts` | `tests/integration/with-user-tx.test.ts` (kmen_app outside withUserTx); `db-invariants.test.ts` (table privileges, roles) | done |
| T-DB-02 | Runtime roles created by SQL with `NOBYPASSRLS`, not in the Neon Console | migration A2 | `db-invariants.test.ts` › roles — in CI and, after each preview migration, against the Neon branch (`deploy-preview.yml`) | done locally; Neon run pending M0.7 |
| T-DB-03 | Hyperdrive caching disabled in every environment | `docs/infra/cloudflare.md` §3 (`--caching-disabled`); comment in `wrangler.jsonc` | `npx wrangler hyperdrive get <id>` after creation | pending (owner creates the configs, M0.7) |
| T-DB-04 | RLS context only via `SET LOCAL` / `set_config(…, true)` inside a transaction | `src/server/db/tx.ts` | `with-user-tx.test.ts`: reset after COMMIT and ROLLBACK on a reused connection; two users interleaved on one pool | base (isolation suite for all tables: M1.6) |
| T-DB-08 | `SECURITY DEFINER` functions pin `search_path = ''`, EXECUTE revoked from PUBLIC | migration C1–C3 | `db-invariants.test.ts` › functions in schema app | base (writing definer functions: M1) |
| T-DB-09 | No `$queryRawUnsafe` / `$executeRawUnsafe`; raw SQL only as tagged templates | `eslint.config.mjs` (`no-restricted-syntax`) | `npm run lint` in CI | done |
| T-DB-10 | Owner URL only in the GitHub `preview`/`production` environment secrets, scoped to the migrate step; locally in `.env.db`, which Next/OpenNext/Wrangler never load | `.github/workflows/deploy-preview.yml`; `prisma.config.ts` | review of the workflow; `npm run check:client-bundle` (no `DATABASE_URL_*` in client bundles) | pending (owner adds the secret) |
| T-DOS-01 (part) | `statement_timeout` 5 s, `lock_timeout` 3 s, idle-in-transaction 15 s on `kmen_app` | migration A2 | `db-invariants.test.ts` › sets the timeouts on the login role | base |
| T-SC-01 | Exact pins + lockfile; `npm audit --audit-level=high`; Dependabot (Prisma 8, TypeScript 7, ESLint 10 majors ignored); CodeQL; npm `allowScripts` allowlist for install scripts; actions pinned by commit SHA | `package.json`, `.github/dependabot.yml`, `.github/workflows/{ci,codeql}.yml` | CI jobs `audit`, CodeQL | done (first CI run after push) |
| T-SC-02 | Secrets never committed: gitleaks in CI, `.env*`/`.dev.vars` gitignored, examples without secrets, client-bundle scan for secret names | `.gitleaks.toml`, `.gitignore`, `scripts/check-client-bundle.mjs` | CI jobs `secrets`, `build` | done (first CI run after push) |
| T-SC-03 | Workflows with least-privilege `permissions:`, `persist-credentials: false`; deploy only from `main` through the `preview` environment | `.github/workflows/*.yml` | review | base (production workflow with required reviewer: M9.5) |
| T-SC-04 | `migrate deploy` only; drift check in CI | `npm run db:drift` | CI job `database` | base (Neon snapshot before production migrations: M9.5) |
| T-AZ-01 (base) | `proxy.ts` only redirects on cookie presence and sets headers; never authorises | `src/proxy.ts`, `src/server/auth/session-cookie.ts` | `tests/unit/proxy.test.ts`; e2e `platform.spec.ts` › proxy | base (authorisation in every action/handler: M1.3) |
| T-AUTH-03 (part) | Strict CSP with per-request nonces, no `unsafe-inline` scripts (ADR 0015) | `src/server/security/headers.ts`, `src/proxy.ts`, `src/app/layout.tsx` | `security-headers.test.ts`; e2e: every script carries its response's nonce, no CSP violations on any page | base (cookies: M1.1) |
| T-OUT-03 (base) | CSP (`frame-ancestors 'none'`, `worker-src 'self'`), HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP, `X-Frame-Options`; static assets via `public/_headers` | `src/server/security/headers.ts`, `public/_headers` | e2e `platform.spec.ts` › security headers, static assets | base (re-checked in M9.1) |
| T-IN-03 (helper) | `Origin` must equal `APP_URL`'s origin on mutating route handlers | `src/server/security/origin.ts` | `tests/unit/origin.test.ts` | base (used by the first mutating handler, M2.4) |
| T-PRIV-01 (part) | Structured logger with a field allowlist; errors reduced to name, code and SQLSTATE | `src/server/log.ts` | `tests/unit/log.test.ts`; `tests/integration/health.test.ts` (no credentials in the log line) | base (full allowlist and audit events: M1.7) |
| T-DOS-03 | Public `/api/health` never touches the database; the deep check needs `x-health-token` = `HEALTH_CHECK_TOKEN` (constant-time compare), generated per deploy by the workflow | `src/server/health/handler.ts`, `src/server/security/constant-time.ts`, `src/server/db/health.ts`, `.github/workflows/deploy-preview.yml` | `tests/unit/health-handler.test.ts` (no DB call without/with a wrong token), `tests/unit/constant-time.test.ts`, `tests/integration/health.test.ts` (RLS shows no organisation), e2e `platform.spec.ts` › health | done (deployed run pending M0.7) |
| T-AI-06 (part) | Secret names never in client bundles | `scripts/check-client-bundle.mjs` | CI job `build` | base (Anthropic key handling: M8) |

## Closed or advanced in M1

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-AUTH-01 | Per-IP `RL_AUTH` before Better Auth on every `/api/auth/*` mutation; Better Auth's limiter in `auth.rate_limits` (3 sign-ins / 10 s per IP and path); client IP from `cf-connecting-ip`; neutral "e-mail or password doesn't match" | `src/server/auth/handler.ts`, `src/server/security/rate-limit.ts`, `src/server/auth/better-auth.ts` | `tests/integration/auth.test.ts` (429 after 3 attempts, rows in `auth.rate_limits`, binding refusal before any DB work); e2e `auth.spec.ts` › counts down | done (limits on the preview: after deploy) |
| T-AUTH-02 | Turnstile on sign-up through Better Auth's captcha plugin (siteverify, fails closed); sandbox cap 25 with an advisory lock | `better-auth.ts`, `sign-up-form.tsx`, migration `domain_tables` C2 | `auth.test.ts` (no token → 400, rejected token → 403, no user created); `integrity.test.ts` › caps live sandboxes; e2e with Cloudflare's real widget | done (real keys: owner) |
| T-AUTH-03 | Cookies `HttpOnly`, `SameSite=Lax`, `Path=/`, `__Secure-` + `Secure` over HTTPS; CSP nonce also for React Aria's injected styles; no `style` attributes in server HTML | `better-auth.ts`, `src/app/layout.tsx`, `src/shared/ui/select.tsx` | `auth.test.ts` (cookie attributes, `__Secure-` over HTTPS); e2e: no CSP violation on any M1 page | done |
| T-AUTH-04 | No cookie cache; sign-out deletes the session row | `better-auth.ts`, `src/features/account/server/actions.ts` | `auth.test.ts` (session gone after sign-out); e2e: the old cookie opens nothing | done |
| T-AUTH-05 | 32-byte token, only SHA-256 stored, 7 days, single use under row lock; a member opening it does not burn it; taken advisor identity refused. Token in the URL fragment only (`/invite#<token>`), stripped on load, carried across sign-in in session storage (never in `next=`), previewed and accepted through server-action bodies; preview shares the per-IP `auth:<ip>` budget | `src/features/orgs/server/invitations.ts`, `src/features/orgs/components/invitation-gate.tsx`, `src/app/(auth)/invite/page.tsx`, migration C2 | `integrity.test.ts` › invitations; `orgs-server.test.ts` (token never stored, malformed tokens never queried, URL has no path or query token); `invitation-gate.test.tsx` (fragment read, `replaceState`, session storage); e2e `orgs.spec.ts` (no request URL carries the token, URL without the fragment after load) | written (fragment part runs in the verification phase) |
| T-AUTH-06 | Owner-issued reset link only for members whose every organisation the issuer owns, checked by the database at issue, preview and use; 24 h, single use, earlier links replaced; sessions deleted and audit events written on use | migration `20261209071420_password_reset_links`, `src/features/orgs/server/password-reset-links.ts`, `src/features/account/server/password-reset.ts` | `tests/integration/password-reset.test.ts` (cross-tenant and multi-org refusal, forged context, direct function calls, expiry, reuse, replaced link, membership change after issue, session revocation, audit); `tests/isolation/password_reset_links.test.ts`; e2e `password-reset.spec.ts` | written (runs in the verification phase) |
| T-AUTH-07 | Reset token in the URL fragment only, removed from the address bar on load, posted in server-action bodies; `referrer: no-referrer`; route-pattern-only error logging | `src/features/account/components/reset-password-form.tsx`, `src/app/(auth)/reset-password/page.tsx`, `src/instrumentation.ts` | `password-reset.test.ts` (URL has no path or query token); component test (fragment read, `replaceState`); e2e (URL without the fragment after load) | written (runs in the verification phase) |
| T-AZ-01 | Every page under `/app/[orgId]`, every action and route verifies session and membership itself | `src/server/auth/context.ts`, `src/features/*/server/actions.ts` | `tests/unit/org-actions.test.ts` (no session/membership → refused before the data layer); `request-context.test.ts` | done |
| T-AZ-02, T-AZ-03 | RLS on all 26 tables; forged org ids yield nothing; foreign objects 404 | migration `domain_tables` C6; `requireMembership()` | `tests/isolation/*.test.ts` (role × operation × table, both orgs), `tenant-catalog.test.ts`, `orgs-server.test.ts` (forged contexts), e2e › 404 for another tenant | done; M9: a foreign id now answers a real HTTP 404 — `loading.tsx` streamed the shell with 200 before `notFound()` ran, so list skeletons moved into route groups (`(list)`, `(overview)`, `(library)`) and detail pages render without a streamed skeleton |
| T-DB-04 | Context reset per transaction under pooling | `src/server/db/tx.ts` | M0 tests + every isolation spec on a shared pool | done |
| T-DB-05 | Advisors see and change only their own book; cannot reassign | policies `OWN_BOOK` + WITH CHECK | `clients.test.ts`, `policies.test.ts` (abuse case 1), `exceptions.test.ts` (assignee) | done |
| T-DB-06 | Composite FKs; same-org trigger for optional references | migration C4b | `integrity.test.ts` › same-organisation references | done |
| T-DB-08 | Writing definer functions only for organisation creation, invitations (`app.current_user_id()`) and password reset links (ADR 0017: issue scoped to the user and org context, consume to the token hash); read-only definer functions for maintenance and the two previews; `search_path` pinned, no PUBLIC execute | migration C2/C3, `20261209071420_password_reset_links` | `db-invariants.test.ts`, `integrity.test.ts`, `password-reset.test.ts` | done (reset functions: written) |
| T-IN-03 | `Origin` = `APP_URL` on `/api/auth/*` mutations (Better Auth alone checks only when cookies are sent, and not at all under test runners) | `src/server/auth/handler.ts` | `auth.test.ts` (cross-site and origin-less sign-in/sign-up → 403) | done |
| T-OUT-01 | Typed results with error codes; expected DB failures mapped in one place; no messages to clients | `src/server/errors.ts`, data layer | `tests/unit/errors.test.ts`, `orgs-server.test.ts` | done |
| T-R-01 (base) | `audit_events` append-only (grants + trigger); writer appends as the actor with `createMany`; org create / member join written inside the definer functions | `src/server/audit.ts`, migration C2/C4d | `audit_events.test.ts`, `integrity.test.ts`, `orgs-server.test.ts` (role changes audited) | base (period close, exports: M4/M6) |
| T-PRIV-01 | Logger allowlist; Better Auth's messages (which contain e-mails) never logged; SQLSTATE read from driver details | `src/server/log.ts`, `better-auth.ts` | `tests/unit/log.test.ts` | done |
| T-PRIV-03 | Deleting an organisation removes every org-scoped row, including append-only ones | migration C4c/C4d, `deleteOrganization()` | `delete-organization.test.ts`, e2e › deletes after the typed name | done (R2 file cleanup: written in M7.2, see below) |
| T-DEMO-01 | Demo profile cannot change its password (Better Auth hook) or delete its organisation (data layer + RLS `kind <> 'demo'`); column grants keep `is_demo` and `kind` out of reach | `better-auth.ts`, `organizations.ts`, migration C6 | `auth.test.ts` › demo password; `orgs-server.test.ts` › DEMO_LOCKED; `delete-organization.test.ts` › demo; `profiles.test.ts`, `organizations.test.ts` (column privileges) | done |
| — | Credentials never in URLs: credential forms POST-only, disabled until hydration, uncontrolled | `src/features/account/components/*` | e2e › never lets a form submit before hydration; component tests | done |

## Closed or advanced in M2 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-IN-01 | Every uploaded row is parsed again with the shared zod schema (strict objects, clawback never positive); `policy_key` recomputed with the insurer's active rules (empty key → `VALIDATION`); line numbers must be exactly `index·2000 + 1 …` and the chunk full unless last; the chunk's `Idempotency-Key` must carry the SHA-256 of the exact body; totals at `complete` are summed from stored lines under the import's row lock, a mismatch fails the import and deletes its lines | `src/features/imports/server/ingest.ts`, `src/features/imports/schemas/rows.ts`, `src/shared/policy-key.ts` | `tests/integration/import-pipeline.test.ts` › tampered chunks, replay ×5, CHUNK_MISMATCH, totals mismatch, missing chunks; `tests/unit/imports/policy-key.test.ts` | written |
| T-IN-02 | File ≤ 15 MiB checked from `Content-Length` and again while reading; chunk body ≤ 1 MiB and ≤ 2,000 rows; registration/create bodies ≤ 4 KiB; `RL_INGEST` per user on every statement and import route (429 + `Retry-After`); oversized files never reach the worker | `src/server/http/responses.ts` (`readBody`, `readJson`), `src/server/http/api-gate.ts`, `src/features/imports/components/import-state.ts` | `import-pipeline.test.ts` › 413, gate order, 429; `tests/unit/imports/import-state.test.ts` | written |
| T-IN-03 | `Origin` = `APP_URL` on every mutating statement and import route (first check of `gateManager`) | `src/server/http/api-gate.ts` | `import-pipeline.test.ts` › gate (missing and foreign Origin → 403) | written |
| T-IN-10 | Zip central directory checked before inflating (≤ 150 MiB, ≤ 50 sheets), ≤ 200,000 rows, 30 s watchdog terminates the worker and restarts it on the next request | `src/features/imports/parser/zip-guard.ts`, `parse.ts`, `src/features/imports/components/parser-client.ts` | `tests/unit/imports/fixtures.test.ts` (zip bomb, too many sheets/rows), `tests/unit/imports/parser-client.test.ts` (watchdog), e2e `import.spec.ts` › refused files | written |
| T-IN-11 | SheetJS CE 0.20.3 from the CDN tarball with integrity in the lockfile, never registry `xlsx`; Papa Parse 5.7.1; parsing runs in a module worker; every row re-validated on the server | `package.json`, `scripts/check-sheetjs.mjs`, `src/features/imports/worker/parser.worker.ts` | CI `npm run check:sheetjs`; T-IN-01 tests | written |
| T-IN-12 | Cell values only, never formulas; the preview renders text through React; formula cells are counted and noted | `src/features/imports/parser/sheetjs-reader.ts`, `src/features/imports/components/preview-table.tsx` | `fixtures.test.ts` › vzorce.xlsx; `tests/component/import-components.test.tsx` | written |
| T-FILE-01 | Originals only through `GET /api/files/{id}?orgId=` after the manager gate and an RLS read of the `statement_files` row (audited `statement.download`); R2 keys never leave the server; file ids are random (UUID v4) | `src/features/statements/server/files.ts`, `routes.ts`, `src/server/storage/statement-store.ts` | `import-pipeline.test.ts` › download, forged org Y context → 404, advisor → 404 | written |
| T-FILE-02 | Registered size and SHA-256 must match the bytes; type sniffed from magic bytes (XLSX zip / CSV text without NUL), never from the name; R2 `put` with `sha256` integrity | `files.ts` (`storeStatementContent`), `src/shared/file-sniff.ts`, `statement-store.ts` | `import-pipeline.test.ts` › HASH_MISMATCH, binary as CSV → 415; `tests/support/bindings.ts` (R2 integrity) | written |
| T-FILE-03 | Upload content type allowlisted (XLSX, CSV); downloads `Content-Disposition: attachment` with RFC 6266 `filename*`, `nosniff`, `private, no-store` | `src/features/statements/server/routes.ts` | `import-pipeline.test.ts` › headers; e2e `import.spec.ts` › download headers | written |
| T-PRIV-02 | Seed and fixtures use 11 fictional insurers, fictional people and `example.com`; no birth numbers or addresses; row errors keep the offending cell in the browser only | `scripts/seed/*`, `src/features/imports/parser/types.ts` (`RowError.value`) | `fixtures.test.ts`; review | written |

## Closed or advanced in M3 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-IN-04 | Normalisation rules are the closed DSL (seven ops, literal args ≤ 16 characters, no regex); the settings page only reorders and switches rules; every change bumps `rules_version`, is audited and re-matches the insurer | `src/shared/policy-key.ts`, `src/features/matching/server/rules.ts`, migration `20261209083026_matching_engine` (position ≥ 1) | `tests/unit/imports/policy-key.test.ts`, `tests/integration/rules-settings.test.ts` (advisor, other tenant, forged context, malformed input) | written |
| T-JOB-01 | Messages carry `{jobId, type, orgId, actorUserId}` only; the consumer claims the run and executes the handler through `withUserTx` as the actor; the seed job additionally requires the actor to be a manager | `src/server/jobs/consumer.ts`, `runs.ts`, `src/features/demo/server/jobs.ts` | `tests/unit/job-consumer.test.ts`, `tests/integration/matching.test.ts` (job as actor), `tests/integration/demo-seed.test.ts` | written |
| T-JOB-02 | `job_runs.idempotency_key` (`match:{importId}:{rulesVersion}`, `rematch:{insurerId}:{version}`, `seed:{orgId}:{anchor}:{stage}`), claim by conditional update with a 120 s heartbeat lease; matching resets automatic results and keys exceptions by `dedupe_key` | `src/server/jobs/runs.ts`, `src/features/matching/server/match-import.ts` | `matching.test.ts` › re-run and redelivery; `demo-seed.test.ts` › re-match, redelivered book stage | written |
| T-JOB-03 | Six deliveries with exponential backoff, then the DLQ consumer marks the run dead (`retries_exhausted`); `PermanentJobError` marks it dead at once; `last_error` holds a short code only; the daily sweep re-sends stale queued runs | `src/server/jobs/consumer.ts`, `cron.ts`, `wrangler.jsonc` (DLQ consumers) | `job-consumer.test.ts`, `tests/unit/worker-handlers.test.ts` | written (alerting: M7.2, see below) |
| T-DB-09 | The matching SQL is static, tagged templates with bound parameters only; arrays are passed as `unnest(${…}::uuid[])` | `src/features/matching/server/match-import.ts`, `jobs.ts` | `npm run lint` (`no-restricted-syntax`); `matching.test.ts` | done |

## Closed or advanced in M4 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-IN-05 | Each inbox action has a strict zod schema (ids, versions, a closed list of resolutions, note ≤ 500, ≤ 1,000 items); the SQL writes only status, resolution, note, resolver and version (or assignee, or snooze date) — never what the client sends for other columns. Managers decide everything; an advisor resolves only rows assigned to them (RLS `exceptions_update`), other rows come back as conflicts; assign, snooze, confirm, manual match and rules are managers' only. Rules from a group are read from the group's stored suggestion, never from the client | `src/features/matching/schemas/inbox.ts`, `src/features/matching/server/decisions.ts`, `inbox-actions.ts` | `tests/integration/inbox.test.ts` (assignee rights, versions and conflicts, closed period, malformed and oversized input, other tenant and forged context) | written |
| T-OUT-02 | The claim list CSV quotes every field, doubles quotes and prefixes cells starting with `= + - @ \t \r` with `'`; amounts are written by `minorToCsv` and refused unless they are plain decimals; served as an attachment with `nosniff` and `private, no-store` | `src/shared/csv-safe.ts`, `src/features/matching/server/claims.ts`, `src/app/api/exports/claims/route.ts` | `tests/unit/shared/csv-safe.test.ts`, `inbox.test.ts` › claim list, e2e `inbox.spec.ts` › CSV headers | written (payout exports: M6) |
| T-R-01 | Every inbox decision and the claim export write an `audit_events` row (action, actor, request id, counts and codes only — no names or amounts) in the same transaction | `decisions.ts`, `claims.ts` (`recordAudit`) | `inbox.test.ts` › audit rows | written (period close: M6) |

## Closed or advanced in M5 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-IN-05 (policies, clients, insurers) | Explicit zod input per action (no spread of client input into Prisma); `version`, `status` and `advisor_id` only through the schemas; advisors may name only their own advisor id (data layer) and RLS WITH CHECK repeats it; inline edit of the advisor and bulk assign are manager-only; optimistic concurrency on `version` (VERSION_CONFLICT with the current row, a stale form rolls back a new client) | `src/features/book/schemas/index.ts`, `src/features/book/server/policies.ts`, `src/features/clients/server/clients.ts`, `src/features/insurers/server/insurers.ts` | `tests/integration/book.test.ts` (advisor_own, FORBIDDEN on advisor change and bulk, version conflicts, rollback); `tests/isolation/policies.test.ts` | written |
| T-DOS-01 | Keyset pagination only (100 rows), HMAC-signed cursors bound to org and filter (key derived from `BETTER_AUTH_SECRET`, ≤ 600 chars); allowlisted sort and filter fields; search ≥ 2 chars, ≤ 100 chars, ≤ 500 client ids; bulk ≤ 1,000 ids | `src/server/security/cursor.ts`, `src/features/book/server/query.ts`, `src/features/clients/server/clients.ts`, `src/server/search/clients.ts` | `tests/unit/security/cursor.test.ts`; `book.test.ts` › foreign/forged cursors | written |
| T-DB-05 (book UI path) | Colleague's or another org's policy/client → 404, never 403; advisors get only themselves as advisor options; detail audit trail visible to managers only (RLS) | `src/features/book/server/detail.ts`, `src/app/app/[orgId]/book/[policyId]/page.tsx`, `src/app/app/[orgId]/clients/[clientId]/page.tsx` | `book.test.ts` › NOT_FOUND cases; e2e `book.spec.ts` › advisor 404 | written |
| T-OUT-01 (book) | Duplicate number → `CONFLICT` with the existing policy's id (same org, visible to the caller); database errors mapped by `expectedDbError` | `policies.ts` | `book.test.ts` › duplicate | written |

## Closed or advanced in M6 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-DB-07 | A closed period row rejects every update (no reopening); payout snapshots are accepted only while their period is `closing`, i.e. inside the close transaction (AFTER trigger, so RLS answers first); lines, exceptions and adjustments of a closed period stay frozen; corrections are adjustments in an open period referencing the snapshot; splits cannot start inside a closed period | migrations `20261209160000_ledger_close`, `20261209170000_snapshot_check_after_rls`; `src/features/ledger/server/close.ts`, `adjustments.ts`, `splits.ts` | `tests/integration/integrity.test.ts` (closed periods), `tests/integration/ledger.test.ts` (close, write-off, concurrent adjustment → version conflict, close order, splits), `tests/isolation/payout_snapshots.test.ts` | written |
| T-R-01 | `period.close`, `adjustment.create`, `split.add` and `payouts.export` write audit events (ids and counts only) in the same transaction | `close.ts`, `adjustments.ts`, `splits.ts`, `export.ts` | `ledger.test.ts` › audit rows | written |
| T-OUT-02 | The payout CSV is built from snapshots through `csv-safe` (formula prefix, all fields quoted), served as an attachment with `nosniff` and `private, no-store`, managers only | `src/features/ledger/server/export.ts`, `src/app/api/exports/payouts/[periodId]/route.ts` | `ledger.test.ts` › payout export (advisor named `=HYPERLINK(…)`), e2e `periods.spec.ts` | written |

## Closed or advanced in M7.1 / M7.5 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-DB-05 (deadlines) | Deadlines are computed per request inside `withUserTx`: advisors see renewals and clawbacks of their own book (RLS on policies) and action rows of their book or assigned to them (RLS on `deadline_actions`); statement items are built for managers only; a colleague's or another org's subject → NOT_FOUND | `src/features/deadlines/server/deadlines.ts` | `tests/integration/deadlines.test.ts` › advisor/forged cases; e2e `deadlines.spec.ts` › advisor on a phone sees only own items | written |
| T-IN-05 (deadline actions) | zod discriminated union per action; subject keys must match the kind's pattern; due date, policy, insurer and advisor are re-derived on the server from the subject, never taken from the client; payout, statement and assignment are manager-only; assignee must be a member of the org; optimistic concurrency on `version` | `src/features/deadlines/schemas/index.ts`, `deadlines.ts` › `actOnDeadline` | `tests/unit/deadlines/grouping.test.ts` › subject keys; `deadlines.test.ts` › VERSION_CONFLICT, FORBIDDEN, VALIDATION | written |
| US-51 (legal citation) | Every notice date on the deadlines screen expands to the rule with its source link, verification date and "not legal advice"; a missing rule shows a warning instead of a date | `src/features/deadlines/components/deadline-row.tsx`, `src/features/legal/components/legal-citation.tsx` | `tests/component/deadlines.test.tsx` | written |

## Closed or advanced in M7.2–M7.4 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-JOB-04 | Cron discovers work through `app.maintenance_*()` (kmen_app only, ids and counts only) and writes per organisation as its **current** owner (`app.org_owner()`), under RLS; one organisation's failure does not stop the others | migration `20261210090000_demo_sandbox_maintenance`; `src/server/jobs/maintenance.ts`, `scheduled.ts`, the tasks in `worker.ts` | `tests/integration/maintenance.test.ts` › owner discovery (ownership moved), refused to `kmen_user`, roll-over writes nothing for a non-owner; `tests/unit/worker-handlers.test.ts` › `forEachOrg`, `runScheduledTasks` | written |
| T-JOB-03 (alerting) | The daily self-check logs an `ERROR` for dead jobs in the last 24 h and jobs without a heartbeat for an hour (Workers Logs) | `src/server/jobs/cron.ts` › `selfCheckTask`, `app.maintenance_job_health()` | `maintenance.test.ts` › self-check | written |
| T-FILE-04, T-PRIV-03 (files) | Discarded files leave R2 seven days after discarding (bytes first, then `purged_at`); a nightly sweep deletes the R2 prefixes of organisations that no longer exist (owner deletions and expired sandboxes) | `src/features/statements/server/purge.ts`, `src/server/storage/org-files.ts` | `maintenance.test.ts` › discarded files; `tests/integration/sandbox.test.ts` › sweep removes only the deleted organisation's prefix | written |
| T-AUTH-02, T-DOS-02 | Sandboxes: at most 25 live across all tenants (advisory lock in `app.create_organization`), 7-day expiry, deleted nightly as their owner; the action is limited per user and per IP (`RL_AUTH`) and needs a session | `src/features/demo/server/sandbox.ts`, `actions.ts` | `sandbox.test.ts` › cap in SQL and for the action, expiry | written (storage per sandbox: see observations) |
| T-DEMO-01 | Demo accounts cannot change their password (M1.9), create organisations or sandboxes, or accept invitations; nobody can change the demo's members or delete it; sign-up answers the demo addresses like a taken address; the demo password is a Worker secret that never reaches the browser — the sign-in buttons post to `/api/demo/sign-in`, which signs in server-side behind the same origin check and per-IP limit as the form | `src/features/orgs/server/{organizations,invitations,members}.ts`, `src/server/auth/better-auth.ts`, `src/features/demo/server/sign-in.ts` | `tests/integration/demo-reset.test.ts` › the demo stays the demo; `tests/integration/auth.test.ts` › demo addresses; `tests/unit/demo/demo-sign-in.test.ts`; e2e `demo.spec.ts` › cross-site post refused | written |
| T-DEMO-02, T-DEMO-03 | Nightly reset: `app.demo_reset()` (kmen_app only, advisory lock, refuses accounts of real organisations) replaces the demo organisation, the seed job rebuilds it; the shell shows the "shared, reset nightly" banner | `src/features/demo/server/reset.ts`, migration `20261210090000_demo_sandbox_maintenance` | `demo-reset.test.ts` › one demo, accounts bound, refusal, not callable on the request path | written |

## Closed or advanced in M8 (written; tests run in the verification phase, M9)

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-AI-01 | Sample cells sent as JSON inside one `<statement_sample>` block with `<` escaped, declared as data in the system prompt; no tools; structured output (`output_config.format`) and zod on the answer; column indexes must exist in the sample, each field once; the user reviews and saves | `src/server/ai/prompt.ts`, `src/features/ai/server/suggest.ts`, `src/features/ai/schemas/index.ts` | `tests/unit/ai/suggest.test.ts` › injection fixture, interpret | written |
| T-AI-02 | Shape-preserving masking in the browser before the request; the server refuses any non-header cell with letters other than A/a or digits other than 9 (amounts with decimals and dates excepted); payload ≤ 16 KB, ≤ 40 columns, ≤ 12 rows; logs carry model, tokens, cost and stop reason only | `src/features/ai/schemas/mask.ts`, `src/features/imports/components/mapping-suggestion.tsx`, `src/server/log.ts` | `tests/unit/ai/mask.test.ts` (property: masked output always passes); `tests/component/mapping-suggestion.test.tsx` › payload; `tests/integration/ai-suggest.test.ts` › unmasked rows | written |
| T-AI-03 | The answer is data: it pre-fills the mapper's selects and confidence badges, nothing is saved until *Uložit šablonu* | `src/features/imports/components/mapper-dialog.tsx` | `mapping-suggestion.test.tsx` | written |
| T-AI-04 | No tools, no function calls, one request per suggestion (one retry after `max_tokens`) | `src/server/ai/anthropic-model.ts` | `tests/unit/ai/anthropic-model.test.ts` › no tools, no fallbacks | written |
| T-AI-05 | Managers only (404 otherwise); flag `AI_MAPPING_ENABLED`; RL_AI 10/60 s per org; 30 per org per Prague day and the global monthly budget from `ai_usage` before each call; every call recorded with its cost; unpriced models are treated as off | `src/features/ai/server/routes.ts`, `budget.ts`, `src/server/ai/pricing.ts`, `src/features/ai/server/deps.ts` | `ai-suggest.test.ts` › 404s, 429, budget day/month, usage rows | written |
| T-AI-06 | Key and gateway token are Worker secrets read only by the AI route; the real provider requires the authenticated gateway (`gateway.ai.cloudflare.com`, `cf-aig-authorization`); `server-only` on the adapter; the fake model is refused in production | `src/server/ai/env.ts`, `src/server/ai/anthropic-model.ts` | `tests/unit/ai/env.test.ts` | written |

## Observations from M7 (for the architecture owner)

- Sandboxes are seeded with the full demo brokerage (7,000 policies, 12
  closed months, ≈ 120 MB with indexes), not the 1,500-policy, 3-month
  sandbox docs/04 §5 sizes at ~8 MB. At the cap of 25 that is ~3 GB, above
  Neon Free's 1 GB per project. Needs a decision before the preview deploy:
  a smaller sandbox variant of the generator, or a lower cap.
  **Resolved (M9):** sandboxes use the reduced generator (`DemoSize`
  `"sandbox"`: 22 % of each fleet, 3 closed months, the waiting month's 11
  files). Measured on the local DB: 1,567 policies, 4,975 statement lines,
  ≈ 4.5 MB of row data — ≈ 8 MB with indexes as seeded, ≈ 10 MB once the
  waiting month is imported; 25 sandboxes ≈ 250 MB. Tests:
  `tests/unit/demo/demo.test.ts` › sandbox, `tests/integration/demo-seed.test.ts`.

## M9 security review — fix pass

Findings and their status: `docs/security/reviews/M9.md` § Fix pass.

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-IN-02, T-DOS-02 (SEC-01) | Per-organisation quotas by kind (files, bytes, imported lines) in `BEFORE` triggers; daily storage alarm at 70 % of the 1 GB plan (numbers resized by SEC-25 below) | migration `20261214130000_tenant_quotas`, `src/server/jobs/cron.ts`, `src/server/errors.ts` (`QUOTA_EXCEEDED`) | `tests/integration/quotas.test.ts`, `tests/unit/cron-tasks.test.ts` › storage alarm | done |
| T-DEMO-02, T-AUTH-02 (SEC-01, SEC-02) | Turnstile (siteverify) before the shared-demo sign-in; one live sandbox per user, 25 in all | `src/server/security/turnstile.ts`, `src/features/demo/server/sign-in.ts`, `demo-sign-in-form.tsx`; `app.create_organization` | `tests/unit/demo/demo-sign-in.test.ts` › Turnstile; `sandbox.test.ts` › one per user | done |
| T-AUTH-05 (SEC-03) | `next` resolved against a fixed base, no control characters, only `/app…` and `/invite` | `src/shared/auth/next-path.ts` | `tests/unit/auth-helpers.test.ts`; e2e `auth.spec.ts` › tab or newline | done |
| T-DEMO-02, T-PRIV-01 (SEC-04) | No session listing or revocation endpoints; demo sessions without IP/user agent; the reset ends them | `better-auth.ts`, `src/features/demo/server/reset.ts` | `auth.test.ts` › session management; `demo-reset.test.ts` › replaces yesterday's demo | done |
| T-AZ-03, T-FILE-04 (SEC-05) | Canonical organisation id from the membership row; sweep skips non-canonical prefixes; `r2_key` prefix check | `src/server/auth/context.ts`, `src/server/storage/org-files.ts`, migration `20261214150000_statement_key_prefix` | `request-context.test.ts`, `import-pipeline.test.ts` › canonical prefix, `sandbox.test.ts` › sweep | done |
| T-AI-05 (SEC-06) | 30 calls per user per day across organisations; RL_AI per organisation and per user | `src/features/ai/server/{budget,routes}.ts`, migration `20261214170000_ai_user_budget` | `ai-suggest.test.ts` › per user | done (reservation deferred) |
| T-PRIV-01 (SEC-07) | Workers invocation logs off (request URLs carry search terms) | `wrangler.jsonc` | `tests/unit/wrangler-config.test.ts` | done |
| T-DB-05, T-IN-05 (SEC-08) | Owning columns of exceptions, deadline actions and job runs change only by managers (trigger) | migration `20261214160000_database_guards` | `tests/isolation/{exceptions,deadline_actions,job_runs}.test.ts` › SEC-08 | done |
| T-DEMO-01 (SEC-09) | Demo profiles cannot join a real organisation by any path; the demo owner cannot write invitations | same migration | `demo-reset.test.ts` › the demo lock in SQL | done |
| T-AUTH-04 (SEC-10) | Absolute session lifetime 30 days | `src/server/auth/context.ts` | `request-context.test.ts` › older than 30 days | done |
| T-AUTH-01 (SEC-11) | Ten sign-in attempts per account per ten minutes | `src/server/auth/account-limit.ts`, `handler.ts` | `auth.test.ts` › per account | done (larger breached list deferred) |
| V5.1.4 (SEC-12) | Display names 1–120 characters | same migration; `better-auth.ts` hook | `auth.test.ts` › display names | done |
| T-FILE-04 (SEC-13) | Purge claims the row before deleting | `src/features/statements/server/purge.ts` | `maintenance.test.ts` › revived after discovery | done |
| T-SC-03 (SEC-14) | Deploy job from `main` only | `.github/workflows/deploy-preview.yml` | `tests/unit/workflows.test.ts` | done (environment branch policy: owner) |
| T-OUT-02, T-OUT-03 (SEC-21, SEC-17) | Formula prefix after whitespace and for full-width forms; HSTS on static files | `src/shared/csv-safe.ts`, `public/_headers` | `csv-safe.test.ts`; e2e `platform.spec.ts` › static assets | done |

## M9 security re-check — fix pass

Findings: `docs/security/reviews/M9.md` § Re-check (2026-12-15), status in its
"Fix pass after the re-check" table.

| ID | Mitigation | Code | Verified by | Status |
|---|---|---|---|---|
| T-DOS-02 (SEC-25) | Quotas sized to the 1 GiB plan: standard organisation 1,000 files / 200 MiB / 50,000 lines; 3 standard organisations and 100,000 lines per user; new imports outside the demo refused above 80 % of the plan (worst case 4,400 B per declared line) | migration `20261215090000_storage_quotas`, ADR 0022, `scripts/db/local-storage-plan.sql` | `recheck-sec-25-quota-sizing.test.ts`; `quotas.test.ts` › per user, global storage guard; `tests/qa/quotas.test.ts` | done |
| T-AI-05 (SEC-24) | AI usage rows outlive their organisation (`org_id` set to NULL), so the per-user daily cap and the monthly budget keep counting them | migration `20261215100000_ai_usage_outlives_org` | `recheck-sec-24-ai-usage-survives-org-deletion.test.ts` | done |
| T-AUTH-01 (SEC-11 re-check) | The per-account limit reads the e-mail from JSON and from form-encoded bodies; any other media type, a missing e-mail or a repeated form field is refused (400) before Better Auth | `src/server/auth/handler.ts` | `recheck-sec-11-account-limit-bypass.test.ts`; `auth.test.ts` › body the limit cannot read | done |
| T-AUTH-01 (SEC-23) | Every sign-in takes a per-account slot before the password check (no concurrent overshoot); a successful one gives it back, so only failures count. A stranger can still lock an account for ten minutes with ten failures — the accepted trade-off of account throttling | `src/server/auth/account-limit.ts` (`refund`), `handler.ts` | `auth.test.ts` › counts only failed attempts | done |
| T-AZ-02 (SEC-22, QA-43) | Writes that grant a read (ADR 0021) stay in the writer's book: a non-manager files or re-homes a policy only for a client of their own book (trigger) and inserts deadline actions only on their own policies, unassigned (policy) | migration `20261215110000_own_book_writes` | `tests/isolation/recheck-sec-22-cross-book-write-to-read.test.ts`; `policies.test.ts`, `deadline_actions.test.ts` › SEC-22; `tests/qa/cross-book.test.ts` › QA-43 | done |
| T-DB-05 (SEC-08 job runs) | Job runs are inserted by managers only; the owning-columns trigger has its own failing test (type, subject, idempotency key — RLS alone allows those changes) | migration `20261215120000_job_runs_insert_managers` | `tests/isolation/job_runs.test.ts` › insert matrix, retargeting | done |
| T-DOS-02 (SEC-27) | At most three sandboxes created per user per Prague day, counted on the profile by `app.create_organization` (columns no runtime role may write); deleting a sandbox does not free a creation | migration `20261215130000_sandbox_daily_cap`, `src/server/errors.ts` (`SANDBOX_DAILY`) | `sandbox.test.ts` › three sandboxes a day | done |
| T-FILE-04, T-DOS-02 (SEC-26) | A discarded original leaves R2 right after the discard (claimed under lock as in SEC-13, as the discarding manager); the daily purge only retries failures — discarded bytes are outside the quota and no longer stay in R2 | `src/features/statements/server/{purge,actions}.ts` | `maintenance.test.ts` › right after the manager's discard; `server-actions.test.ts` › discards a statement file | done |
| T-PRIV-01 (SEC-04 hook) | The session hook that drops IP and user agent of demo sessions is pinned by a real sign-in through Better Auth (fails when the hook is unwired) | `src/server/auth/better-auth.ts` (`session.create.before`) | `demo-reset.test.ts` › demo sessions keep no client data | done |

## CI findings of the first pull-request run (2026-12-17)

| Ref | Finding | Resolution | Verified by | Status |
|---|---|---|---|---|
| T-SC-02 | gitleaks `generic-api-key` in `tests/unit/health-handler.test.ts` (commit `1b9828f`): a fake 64-hex deep-check token in a unit test, no real secret | The exact fingerprint in `.gitleaksignore` (history cannot change; no rule widened in `.gitleaks.toml`); the constant is now built from a repeated pattern so later commits do not match | CI job `secrets` | done |
| T-DOS-01 | CodeQL `js/user-controlled-bypass` on the book and client lists: whether the cursor's HMAC was checked depended on whether the request carried a cursor. A missing cursor never granted anything (first page, scoped by the member context and RLS) | `readPageCursor()` checks the signature on every page request (the first page as `""`, which never verifies); input decides only how the result is read | `tests/unit/security/cursor.test.ts` › reading a page request's cursor; `book-paging.test.ts`, `book-branches.test.ts` (forged and foreign cursors) | done |
| T-IN-11 | CodeQL `js/missing-origin-check` on the parser worker's `message` listener. A dedicated worker hears only the page that created it | The worker reads only messages with an empty `origin` (its own port; a window's postMessage always carries one) whose shape passes `toWorkerSchema`; a malformed message naming a file is answered `failed` so the page does not wait | `tests/unit/imports/worker-protocol.test.ts`; e2e `import.spec.ts` (every import goes through the check) | done |
| T-SC-01 | CodeQL `js/insecure-temporary-file` in the e2e helper writing demo statements to the OS temp dir | `mkdtempSync` (unpredictable name, mode 0700) and files written `wx`, mode 0600 | e2e inbox journeys (`tests/e2e/demo-brokerage.ts`) | done |
| T-SC-01 | CodeQL alerts in `docs/design/tools/**` (`js/file-system-race`, `js/regex-injection`, `js/insecure-temporary-file`): the design team's local capture scripts, never bundled, deployed or run in CI, arguments from the person running them | Excluded from analysis by `paths-ignore` in `.github/codeql/codeql-config.yml` (referenced from `codeql.yml`); the scripts are the design-director's and stay as written. Everything else, tests and `scripts/` included, is analysed | CodeQL workflow | done |

## Findings of the first preview deploy (2026-12-17)

| Ref | Finding | Resolution | Verified by | Status |
|---|---|---|---|---|
| T-OUT-03 | On `kmen-preview` the shared-demo buttons on `/sign-in` stayed disabled: the CSP allowed Turnstile's challenge frame on `/sign-up` only, so the widget on the sign-in page (and on an organisation's first-run overview) was blocked and never issued a token. The e2e journeys stub the widget, which renders no frame | `rendersTurnstile()` in `src/server/security/headers.ts` lists the pages that render the widget (`/sign-up`, `/sign-in`, `/app/<org id>`); only they get `frame-src https://challenges.cloudflare.com`, every other page keeps `frame-src 'none'` | `tests/unit/proxy.test.ts` › frame only on widget pages; e2e `platform.spec.ts` › security headers; e2e `demo.spec.ts` › manager entry with the real widget (fails on the old policy) | done |

## Observations from M3 (for the architecture owner)

| Ref | Observation | Proposal |
|---|---|---|
| M3-1 | The seed job bundles SheetJS (writer and parser) into the Worker; after M1 the 4 MiB gzip budget had 123 KiB headroom. Not measured in the code phase. | Measure in M9 (`npm run check:worker-size`). If over: a separate jobs Worker, or pre-generated history files — a decision for the owner (ADR 0018). **M9: over budget** — 6,602 KiB gzip against the 4,096 KiB budget (Workers Paid hard limit 10 MiB is met); breakdown in `docs/perf/baseline.md` § M9. Resolved 2026-12-10: budget raised to 7 MiB gzip, one Worker (ADR 0020). |
| M3-2 | Windows-1250 statements (Rosnička, Ledňáček) are decoded with `TextDecoder("windows-1250")` when the seed parses them in workerd; workerd's support for legacy encodings is not verified. | Check in M9 with the seed job on the preview; fall back to the table decoder in `cp1250.ts` if needed. **Verified (M9, local workerd):** `new TextDecoder("windows-1250")` decodes `Šščřžý` correctly; no fallback needed. Still to repeat on the deployed preview. |

## Observations from M2 (for the architecture owner)

| Ref | Observation | Proposal |
|---|---|---|
| M2-1 | The upload hashes the buffered body (≤ 15 MiB) instead of a streaming `DigestStream`; the size cap is enforced before and while reading, so memory stays bounded. | Keep; revisit if the limit grows. |
| M2-2 | The parser worker runs under `worker-src 'self'`; whether Turbopack's worker bootstrap needs `blob:` is not yet verified in the Worker build. | Check in M9 (e2e `import.spec.ts` fails on any CSP violation); never widen `worker-src` without an ADR. **Verified (M9):** the import journeys parse in the Web Worker in the OpenNext build under `worker-src 'self'` with no CSP violation (desktop and phone). Zod 4's `Function("")` probe raised a violation in the browser; it is now off (`z.config({ jitless: true })` in `src/shared/zod.ts`, lint-enforced) instead of allowing `unsafe-eval`. |
| M2-3 | e2e journeys seed insurers with the owner URL from the test process (no insurer screen before M5), through `pg`, which is installed only as a dependency of `@prisma/adapter-pg`. | Declare `pg` as a dev dependency (needs approval) or replace the seeding once M5 ships the insurer screen. |

## Observations from M1 (for the architecture owner)

| Ref | Observation | Proposal |
|---|---|---|
| M1-1 | The sign-in copy (04-screens §1) says "ask the organisation's owner for a reset link", and the decision says password reset is a one-time link the owner copies. An owner-issued reset link would let the owner of org A take over a user who also owns org B. | **Resolved** (ADR 0017): only for members whose every organisation the issuer owns, enforced in the database; T-AUTH-06, T-AUTH-07. |
| M1-4 | Invitation links kept the token in the URL path (`/invite/<token>`); Workers invocation logs record request URLs, so a pending invitation token could reach Cloudflare's logs. | **Resolved** (M2, ADR 0017 § Invitation links): `/invite#<token>`, previewed after hydration; nothing was deployed, so the old path is gone without a redirect. T-AUTH-05. |
| M1-2 | The per-IP `RL_AUTH` binding and Better Auth's limiter key on `cf-connecting-ip`; Cloudflare sets it in production, locally any client can send it (used by the e2e suite). | Nothing to change; noted so nobody trusts the header outside Cloudflare. |
| M1-3 | Sign-in was at 158.8 of 160 KiB. | **Done**: the entry pages get server-rendered copy as props and ship no next-intl client runtime (ADR 0016, update); `/sign-up` and `/reset-password` are under the same 160 KiB budget test. |

## Observations from M0 (for the architecture owner)

| Ref | Observation | Proposal |
|---|---|---|
| M0-1 | `GET /api/health` was public and opened a database transaction; a pinger every few minutes would keep Neon awake (0.25 CU × 730 h ≈ 182 CU-hours > the Free plan's 100). | **Resolved 2026-12-08:** public liveness only; deep check behind a per-deploy token (T-DOS-03). |
| M0-2 | `npm audit` reported 3 high (`effect` ≤ 3.22.0 ReDoS via `prisma` CLI → `@prisma/config`) and 4 moderate (`terser` < 5.51.3 via `@opennextjs/aws` and Vite). Both are dev/build-time only. | Fixed with `overrides` (`effect` 3.22.6, `terser` 5.51.4) in `package.json`; remove them when Prisma and OpenNext ship the fixed versions. |
| M0-3 | Node-runtime `proxy.ts` is "experimental" in OpenNext (build warning). | Keep the e2e header/redirect tests on every PR; fallback per ADR 0002. |

## ASVS 5.0 level 2 — chapters touched in M0

| Chapter | Requirement area | Where |
|---|---|---|
| V3 Web frontend security | CSP, `nosniff`, HSTS, `Referrer-Policy`, framing | rows T-OUT-03, T-AUTH-03 |
| V3.5 Browser origin separation | Origin check for state-changing requests | T-IN-03 |
| V8 Authorization | Deny by default at the data layer; no authorisation in the proxy | T-DB-01, T-AZ-01 |
| V13 Configuration | Secrets outside the repository and client bundles; dependency hygiene | T-SC-01, T-SC-02, T-DB-10 |
| V16 Security logging | Structured logs without personal data or secrets | T-PRIV-01 |
