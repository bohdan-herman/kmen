# Kmen — project memory

Commission reconciliation for independent Czech insurance brokers. Insurer
statements (XLSX/CSV, 11 layouts) are parsed **in the browser** (Web Worker),
matched to the book of business, and every mismatch lands in an **exceptions
inbox** with bulk actions. Periods close into immutable advisor payouts; a
deadlines screen shows renewal windows (§ 2807 OZ) and overdue statements.
Focus: a data-heavy web app — large tables, imports, strict tenant isolation,
measured performance.

## Stack (decided — see docs/adr)

- Next.js ≥ 16.5 (App Router), React 19, TypeScript strict, Tailwind CSS 4
- Cloudflare Workers via `@opennextjs/cloudflare` ≥ 1.20.20 (Workers Paid), custom
  `worker.ts` with `fetch` + `queue` + `scheduled`; Hyperdrive, R2, Queues, Cron,
  Rate Limiting, Turnstile, AI Gateway
- **Neon Postgres 18 — no Supabase anywhere** (ADR 0001)
- Prisma **7.10.x pinned**; always `npx prisma@7 …` (npm `latest` is Prisma 8 RC)
- Better Auth (self-hosted, ≥ 1.7.30), tables in schema `auth`
- TanStack Table v9 + Virtual, React Aria Components, zod ≥ 4.5, next-intl (cs, en)
- SheetJS CE 0.20.3 **from cdn.sheetjs.com** (never npm `xlsx`), Papa Parse ≥ 5.7.1
- Vitest, Playwright, fast-check, k6; GitHub Actions
- Claude API (`claude-haiku-5-5`) only for the mapping suggestion (M8, cap $10/month;
  no server-side refusal fallback for this model — handle `refusal` in code)

## Commands

Node 24 (`.nvmrc`), npm. Local Postgres runs in Docker on port **57432**.

| Task | Command |
|---|---|
| Install (also generates the Prisma client and `cloudflare-env.d.ts`) | `npm ci` |
| Local DB up / first setup | `npm run db:up` → `npm run db:setup` (migrate deploy + local `kmen_app` password) |
| New migration (local) | `npx prisma@7 migrate dev --create-only --name <x>`, add the hand-written SQL, then `npx prisma@7 migrate dev` |
| Drift check | `npm run db:drift` |
| Dev server (bindings via Miniflare) | `npm run dev` → http://localhost:3000 |
| Workers runtime preview (workerd) | `npm run preview` (build + serve on :3000); serve only: `npx opennextjs-cloudflare preview --port 3000` |
| Typecheck / lint | `npm run typecheck` / `npm run lint` |
| Unit + component tests | `npm test` |
| Integration + isolation tests (needs the local DB) | `npm run test:integration`; all projects with coverage: `npm run test:coverage` |
| QA suite (CRUD, filters, roles; `QA-nn` regression tests) | separate DB `kmen_qa`: `DATABASE_URL_OWNER`/`DATABASE_URL_APP` pointing at it, `npx prisma@7 migrate deploy`, `npm run test:qa` (docs/qa/crud-and-filters.md) |
| Statement fixtures (11 layouts, 50k bench, edge cases → `tests/fixtures/generated`, never committed) | `npm run seed:fixtures` |
| E2E (desktop + phone, against workerd; build and fixtures first; import journeys seed insurers via `DATABASE_URL_OWNER`) | `npm run cf:build && npm run seed:fixtures && npm run test:e2e`; a server already on :3000 is reused as is (stale build or `.dev.vars`!) — `E2E_PORT=3100 npm run test:e2e` starts a fresh one |
| Bundle checks (after `cf:build`) | `npm run check:client-bundle`, `npm run check:worker-size`, `npm run check:parser-bundle` (worker chunk ≤ 300 KB gzip) |
| SheetJS source check (CDN tarball, never registry `xlsx`) | `npm run check:sheetjs` |
| Design contrast check | `npm run design:contrast` |
| Mapping suggestion locally (fake model, no key) | `AI_MAPPING_ENABLED=true` + `AI_PROVIDER=fake` in `.dev.vars`; the golden-set eval against Claude is not built yet and costs money (ask first) |
| Parse benchmark | _M2_ |
| Seed demo data | job `seed_sandbox` (`queueDemoSeed()` in `src/features/demo/server/jobs.ts`; generator in `src/features/demo/seed`, manifest via `buildDemo()`); a sandbox from the empty overview (*Načíst ukázkovou kancelář*); the shared demo from the nightly Cron below |
| Cron locally (against `npm run preview`) | daily maintenance: `curl "http://localhost:3000/cdn-cgi/local/scheduled?cron=15+1+*+*+*"`; demo reset + sandbox expiry + orphaned files: `…?cron=30+1+*+*+*` (needs `DEMO_ACCOUNT_PASSWORD` in `.dev.vars`) |
| Deploy preview | CI workflow `deploy-preview.yml` on push to `main` (enabled by repo variable `DEPLOY_PREVIEW=true`) |

Local files (gitignored, copy from the examples): `.env.db` (tooling DB URLs —
never `.env`, which Next/OpenNext/Wrangler would bundle into the Worker) and
`.dev.vars` (Worker vars and secrets). `.dev.vars` needs `BETTER_AUTH_SECRET`
(`openssl rand -base64 48`) and, for the deep health check in e2e,
`HEALTH_CHECK_TOKEN` (`openssl rand -hex 32`) and, for the shared demo and its
e2e journey, `DEMO_ACCOUNT_PASSWORD` (`openssl rand -base64 18`; never
committed); the Turnstile keys in the
example are Cloudflare's documented **test** keys (always pass, invisible) —
never put real keys there. E2E needs internet for one journey (Cloudflare's
real Turnstile widget) and for siteverify; the other journeys stub the widget.

## Docs map

- `docs/01-brief.md` — personas, user stories (US-xx), MVP, non-goals, demo script
- `docs/02-architecture.md` — containers, flows, API surface, NFR budgets, env vars
- `docs/03-roadmap.md` — milestones M0–M9, task ids (M2.4…)
- `docs/04-domain-and-seed-data.md` — glossary, commission arithmetic, 11 fictional insurer formats
- `docs/adr/` — 0001 Neon instead of Supabase · 0002 OpenNext hosting · 0003 Prisma + Hyperdrive ·
  0004 RLS-enforced Prisma · 0005 migrations · 0006 Better Auth · 0007 R2 · 0008 browser parsing ·
  0009 matching · 0010 money/ledger · 0011 jobs · 0012 AI · 0013 legal rules · 0014 grid/UI ·
  0015 CSP nonces (every page dynamic) · 0016 auth pages: native controls, fetch to Better Auth,
  copy as props · 0017 owner-issued password reset links · 0018 matching details and staged demo seed ·
  0019 demo reset and Cron maintenance tasks · 0020 Worker bundle budget 7 MiB ·
  0021 cross-book visibility (client of a held policy, policy of an assigned deadline)
- `docs/security/threat-model.md` — threats T-xx mapped to roadmap tasks
- `docs/infra/cloudflare.md` + `wrangler.jsonc` — resources, bootstrap, limits
- `prisma/schema.prisma` (every table), `prisma/migrations/` (DDL + roles, RLS, triggers,
  definer functions, legal-rule seed rows) — the single source of truth since M1.5
- `docs/security/checklist.md` — threat items → code and tests; `docs/perf/` — measured numbers
- `docs/design/**` — design system and screens (design-director)

## Non-negotiable conventions

**Data access and isolation**
- All DB access goes through `src/server/**` / `src/features/*/server` functions
  that take a context and return DTOs. Routes and actions are thin:
  zod-parse → `getRequestContext()` → `requireRole()` → server function.
- Every user-scoped query runs inside `withUserTx(db, ctx, fn)`
  (`src/server/db/tx.ts`): `SET LOCAL ROLE kmen_user` +
  `set_config('app.user_id'|'app.org_id', …, true)`. The login role
  `kmen_app` has **no** domain privileges — outside `withUserTx` you get
  `permission denied`. Do not "fix" that by granting privileges.
- Jobs act as `actorUserId`; Cron acts as the org owner after `app.maintenance_*()`
  lists ids. No runtime code uses the owner role or bypasses RLS.
- Hyperdrive caching stays **disabled** (RLS context is not part of a cache key).
- `src/proxy.ts` never authorises. Server actions are public endpoints — authorise
  inside each one.
- Required intra-tenant FKs are composite `(org_id, x_id)`; new tables follow.
- New table ⇒ same migration enables RLS, adds policies `TO kmen_user`, grants,
  `updated_at` trigger, and isolation tests. CI fails otherwise.
- `$queryRaw` only as tagged templates; never `…Unsafe`.

**Money and dates**
- Money is `bigint` haléře in `*_minor`; rates are basis points; rounding only via
  `src/server/money.ts` (mirrored in SQL). Format with `Intl` (`cs-CZ`, CZK).
- Legal dates come from `legal_rules` by code + effective date (ADR 0013); never
  hard-code "42 days".

**Imports**
- The parser in `features/imports/parser` is isomorphic: no DOM, no Node APIs, no
  imports from `server/`. The server re-validates every row and recomputes
  `policy_key`; chunk and import endpoints are idempotent.
- Normalisation rules are the closed DSL — never user regex.

**General**
- UUIDs only in URLs; keyset pagination only; zod at every boundary.
- Typed results for expected failures; no stack traces to clients.
- Logs: allowlisted fields; never names, amounts, cell contents, tokens.
- CSV exports go through `csv-safe` (formula-injection prefix).
- No real company names or real people in demo data — fictional insurers only.
- Code, comments, commits and docs in English; UI in Czech and English.
- Conventional Commits; commit dates are always real.

## Working mode (from M2)

Code phase M2–M8: per milestone only typecheck + lint; tests are written with
the code but run in the verification phase (M9): full suite green, one design
review across all screens with one fix pass, security pass, then
PR/CI/merge, migrations to Neon, preview deploy, load test, README.

## Definition of done (per milestone)

Acceptance criteria met · typecheck, lint, unit, component, integration,
isolation, e2e and OpenNext build green · tests for new behaviour · every designed
state built (loading, empty, error, partial) · axe clean · performance checks of
the milestone recorded · threat items of the milestone closed in
`docs/security/checklist.md` · docs and this file updated · committed on
`feat/m<N>-<slug>`.

## Ownership

- design-director: `docs/design/**`, `src/styles/tokens.css` (tokens only —
  engineers never edit them; report issues instead)
- engineer: all code, migrations, tests, CI, `docs/perf/**`,
  `docs/security/checklist.md`, the commands table above
- idea-architect: brief, architecture, ADRs, threat model, roadmap (changes to a
  decision ⇒ new ADR that supersedes the old one)
- The user: accounts, secrets, payments, pushing, deploying, load tests (asks first)

## Gotchas

- `npx prisma` without `@7` installs the Prisma 8 CLI, which cannot read this schema.
- Create `kmen_app` by migration/SQL, never in the Neon Console (BYPASSRLS via
  `neon_superuser`).
- `SET ROLE` ignores role-level settings: timeouts live on `kmen_app`; jobs use
  `SET LOCAL statement_timeout` (≤ 50 s; Hyperdrive caps queries at 60 s).
- Neon scales to zero after 5 min: the first request after idle is slow — measure
  it separately; do not "fix" with keep-warm pings (CU-hour budget).
- Cache Components are not fully supported by OpenNext yet — do not enable.
- Every page renders per request (CSP nonce, ADR 0015): the root layout awaits
  `connection()`; do not add `generateStaticParams`/ISR.
- Turbopack traces every `node_modules` file through the Prisma wasm loader;
  `outputFileTracingExcludes` in `next.config.ts` keeps dev-tool wasm out of the
  Worker, and `npm run check:worker-size` fails if a new one slips in.
- Modules imported by `worker.ts` or `src/proxy.ts` cannot `import "server-only"`
  (bundled without the react-server condition); keep them secret-free.
- npm blocks dependency install scripts unless listed in `allowScripts`
  (package.json); approve new ones deliberately with `npm install-scripts`.
- Queue messages are ≤ 128 KB: ids only, never rows.
- Zod < 4.5 uses much more memory on Workers.
- Never edit a committed migration (the init one is applied on Neon `preview`);
  every schema change is a new migration.
- Prisma's CLI ignores `sslmode=verify-full`/`verify-ca` (it connected in plain
  text to a non-TLS server): owner URLs use `sslmode=require&sslaccept=strict`;
  `tests/support/db.ts` turns that into `verify-full` for node-postgres.
- Better Auth: import from `better-auth/minimal` (the default entry bundles
  Kysely twice); its rate limits and Turnstile plugin run only on HTTP calls to
  `/api/auth/*`, not on `auth.api.*`; its logger is reduced to error fields
  because messages contain e-mails.
- Entry pages (`/sign-in`, `/sign-up`, `/invite`, `/app/new`,
  `/reset-password`) have a 160 KiB JS ceiling: no React Aria, zod, next/link,
  lucide-react or client next-intl there — client components get a typed
  `copy` prop built in `src/features/*/server/copy.ts` (ADR 0016). Neither the
  root nor the `(auth)` layout renders `NextIntlClientProvider`; the root
  `error.tsx` uses `ERROR_COPY` + `useAppLocale()`. Credential forms are
  `method="post"`, uncontrolled (read `FormData`) and disabled until hydrated.
- Password reset and invitation links carry the token in the URL **fragment**
  (`/reset-password#<token>`, `/invite#<token>`) so it never reaches a server
  log; never move it into the path or query (ADR 0017). The invitation token
  crosses sign-in/sign-up in `sessionStorage`; `next` is the bare `/invite`. The issuing rule lives in
  `app.password_reset_allowed()` — change it only with a migration and the
  tests in `tests/integration/password-reset.test.ts`.
- CSP and React Aria: `<meta property="csp-nonce">` in the root layout feeds the
  styles it injects; `SelectField` renders after hydration (its hidden
  `<select>` has an inline `style` attribute the CSP blocks in server HTML).
  Never server-render a `style` attribute.
- `INSERT … RETURNING` needs the SELECT policy too: write rows the writer may
  not read back (audit events by advisors) with `createMany`.
- `worker.ts` is the jobs' composition root: `src/server/jobs` knows no feature,
  so each feature's handler is registered there. Wrangler aliases
  `server-only` to `src/server/server-only-shim.ts` for that bundle.
- The demo generator is pure and deterministic; its amounts use the twins in
  `src/shared/commission.ts`. Change the matching SQL ⇒ change the twin and the
  generator together, or the demo month stops matching its manifest.
- Inbox decisions are versioned bulk updates (`UPDATE … FROM unnest(ids,
  versions)`): a row changed meanwhile comes back as a conflict, never
  overwritten; the UI hides rows with `useOptimistic` and the action's
  `revalidatePath` brings the truth. The keyboard model lives in
  `features/matching/components/inbox/inbox-model.ts` (pure, unit-tested).
- Ledger (ADR 0010): a closed period row is final (trigger), snapshots are
  inserted only while the period is `closing` — tests that need a snapshot
  set the period to `closing` first. Adjustments bump the period's version.
  Payout arithmetic: `features/ledger/payout.ts` (TS) = `advisorTotals` (SQL).
- Client search: `clients.name_search` is generated from
  `app.fold_czech(display_name)` with a trigram index; compare it with
  `app.fold_czech(query)`, never translate() at query time.
- E2E inbox journeys seed the demo book as the owner (`tests/e2e/demo-brokerage.ts`)
  and import the generated statements through the UI; they take minutes.
- Cron tasks are registered in `worker.ts` (`createScheduledHandler`); discovery
  goes through `app.maintenance_*()` as `kmen_app`, every write per org as its
  current owner (`ownerContext`). Tests call the per-org functions, never a
  whole task that would touch other test files' tenants.
- The shared demo is rebuilt only by `app.demo_reset()` (kmen_app, definer) +
  the seed job; RLS refuses deleting a demo org to everyone. Demo profiles
  (`is_demo`) get `DEMO_LOCKED` for new orgs, sandboxes and invitations.
  Running `tests/integration/demo-reset.test.ts` replaces the local demo and
  its password — run the `30 1 * * *` Cron again afterwards.
- Only `tests/integration/sandbox.test.ts` creates live sandboxes (the cap of 25
  counts across all tenants, so another file doing it would race).
- Never put `loading.tsx` above a page that can `notFound()`: the skeleton starts the
  stream and the status stays 200. List skeletons live in route groups
  (`book/(list)/loading.tsx`); detail pages have none. A `loading.tsx` gets **no
  props** — reading `params` there throws on every navigation (React #441 in the
  browser); take route values from `useParams()` in a client leaf
  (`tests/unit/loading-boundaries.test.ts`). Flex columns in skeletons need `min-w-0`
  or a wide placeholder bar widens the phone page.
- Local render errors are in workerd's trace store, not in the preview's stdout:
  `.wrangler/state/v3/observability/miniflare-wobs-trace-store/*.sqlite`, table `logs`
  (`request.error` lines with route and digest).
- Browser-reachable modules import `z` from `@/shared/zod` (jitless): zod's
  `Function("")` probe is reported as a CSP violation even though it is caught.
- State set inside an async transition commits only when the action returns; move
  cursors/selection before `startTransition`, keep only `useOptimistic` setters inside.
- The parser runs in up to two workers (`parser-client.ts`, one per core beside the
  page's thread); a file stays with the worker that read it, and the workbench reads
  one file per worker at a time so each 30 s watchdog times only its own file. The
  worker reads only messages from its own port that pass `toWorkerSchema`.
- Keyset pages read their cursor through `readPageCursor()` (the first page is `""`):
  the HMAC check runs on every request, never only when a cursor was sent.
- Every import/statement route, including the status poll, counts against `RL_INGEST`
  (60 per user per 10 s): never poll several imports at once.
- Local workerd runs the queue consumer in the same process as the pages, one
  batch at a time: queue-heavy e2e journeys slow each other down on a busy machine
  (`--workers=2` if the 11-file imports time out); production does not share that.
- Tenant quotas live in DB triggers (`tenant_quotas`, `storage_quotas`, ADR 0022):
  per org kind (standard 50,000 lines / demo / sandbox) files, bytes and lines;
  3 standard organisations and 100,000 lines per user; 1 live sandbox per user and
  3 created per day (`profiles.sandboxes_on_day`; tests reset it).
  A new import outside the demo is refused above 80 % of `app.storage_plan_bytes()`
  (1 GiB; `db:setup` raises it to 50 GiB locally — rerun
  `scripts/db/local-storage-plan.sql` on any other local database). They answer
  `QUOTA_EXCEEDED` / `SANDBOX_EXISTS`; a test that needs more rows than a sandbox
  allows must use a standard org. The daily Cron warns above 70 %
  (`app.maintenance_database_bytes()`).
- `statement_files.r2_key` must start with `org/<org_id>/` (CHECK): fixtures use
  `org/${orgId}/statements/…`, never another prefix.
- `clients.display_name` has the ICU collation `cs-CZ-x-icu`: `ORDER BY` it is Czech
  order with no `COLLATE` in queries. People are stored surname first.
- Sessions end 30 days after sign-in whatever the activity
  (`SESSION_ABSOLUTE_LIFETIME_MS` in `getRequestContext`); sign-in also has a
  per-account limit (10 failures per 10 min, `auth.rate_limits` key
  `signin-account:<sha256>`; a successful sign-in gives its slot back) that the
  shared demo accounts skip. Only JSON and form-encoded sign-in bodies pass.
- Workers invocation logs are off (`observability.logs.invocation_logs: false`):
  request URLs never reach Cloudflare's log store; only our allowlisted `log.*` lines do.
- LIKE searches go through `likeLiteral()` (`src/server/search/text.ts`) and names
  compare folded (`foldCzech`); Prisma's `contains` does not escape `%` and `_`.
- A renewal notice is overdue only until its arrival date (`notice_deadline`);
  after it the item is *Zmeškané* (`isMissed` in `features/deadlines/grouping.ts`),
  never counted as overdue. The payout day is listed only once the org has a
  non-house advisor and a period.
- Clawback expectations leave the deadlines when the month they were due in is
  closed; the overview's *Termíny tento týden* counts today–Sunday only and
  *Chybějící provize* = open, awake missing payments (the inbox's *chybí*).
- The theme (*Systém / Světlý / Tmavý*) is the `kmen-theme` cookie, rendered as
  `<html data-theme>` by the root layout; the client sets it at once on change.
- E2E: give each test its own `cf-connecting-ip` (`asDistinctClient`) or the
  per-IP auth limits (3 sign-ins per 10 s) trip; server actions that redirect
  navigate client-side (no `load` event) — assert with `toHaveURL`. Measure sheets
  and popovers after `settled(page)`: their transform transition outlives
  `data-entering`. A server you start yourself on another port needs
  `--var APP_URL:http://localhost:<port>` or Better Auth answers sign-ups with 403.
