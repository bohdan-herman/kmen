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
