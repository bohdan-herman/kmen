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

Filled in by the engineer as they become real (M0).

| Task | Command |
|---|---|
| Install | _TBD_ |
| Local DB | `docker compose up -d` _(TBD)_ |
| Migrate (local) | `npx prisma@7 migrate dev` |
| Dev server | _TBD_ |
| Workers runtime preview | _TBD_ (`opennextjs-cloudflare build && opennextjs-cloudflare preview`) |
| Typecheck / lint | _TBD_ |
| Unit + component tests | _TBD_ |
| Integration + isolation tests | _TBD_ |
| E2E | _TBD_ |
| Parse benchmark | _TBD_ |
| Seed demo data | _TBD_ |
| Deploy preview | _TBD_ (CI on push to `main`) |

## Docs map

- `docs/01-brief.md` — personas, user stories (US-xx), MVP, non-goals, demo script
- `docs/02-architecture.md` — containers, flows, API surface, NFR budgets, env vars
- `docs/03-roadmap.md` — milestones M0–M9, task ids (M2.4…)
- `docs/04-domain-and-seed-data.md` — glossary, commission arithmetic, 11 fictional insurer formats
- `docs/adr/` — 0001 Neon instead of Supabase · 0002 OpenNext hosting · 0003 Prisma + Hyperdrive ·
  0004 RLS-enforced Prisma · 0005 migrations · 0006 Better Auth · 0007 R2 · 0008 browser parsing ·
  0009 matching · 0010 money/ledger · 0011 jobs · 0012 AI · 0013 legal rules · 0014 grid/UI
- `docs/security/threat-model.md` — threats T-xx mapped to roadmap tasks
- `docs/infra/cloudflare.md` + `wrangler.jsonc` — resources, bootstrap, limits
- `prisma/schema.prisma`, `db/rls.sql` (draft; folded into migrations in M0/M1, then deleted)
- `docs/design/**` — design system and screens (design-director)

## Non-negotiable conventions

**Data access and isolation**
- All DB access goes through `src/server/**` / `src/features/*/server` functions
  that take a context and return DTOs. Routes and actions are thin:
  zod-parse → `getRequestContext()` → `requireRole()` → server function.
- Every user-scoped query runs inside `withUserTx(ctx, fn)`: `SET LOCAL ROLE
  kmen_user` + `set_config('app.user_id'|'app.org_id', …, true)`. The login role
  `kmen_app` has **no** domain privileges — outside `withUserTx` you get
  `permission denied`. Do not "fix" that by granting privileges.
- Jobs act as `actorUserId`; Cron acts as the org owner after `app.maintenance_*()`
  lists ids. No runtime code uses the owner role or bypasses RLS.
- Hyperdrive caching stays **disabled** (RLS context is not part of a cache key).
- `proxy.ts` never authorises. Server actions are public endpoints — authorise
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
- Queue messages are ≤ 128 KB: ids only, never rows.
- Zod < 4.5 uses much more memory on Workers.
