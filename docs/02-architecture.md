# Kmen — architecture

> Stage: ARCHITECT · 2026-12-08. Decisions are recorded in [docs/adr](adr/);
> this document shows how they fit together. Platform facts were verified
> against official docs on 2026-12-08 (§17). Platform override:
> **Neon Postgres + own API, no Supabase** ([ADR 0001](adr/0001-backend-neon-and-own-api.md)).

## 1. Shape of the system

Boring core, two signature choices.

- **Boring:** one Next.js 16 app on Cloudflare Workers (OpenNext); Postgres
  (Neon) through Prisma 7 and Hyperdrive; R2 for files; Queues and Cron for
  background work; Better Auth for sessions.
- **Signature 1 — statements parsed in the browser.** A module Web Worker reads
  XLSX/CSV in any of 11 layouts and Czech encodings, previews and validates rows,
  and uploads normalised rows in idempotent chunks; the server re-validates
  everything ([ADR 0008](adr/0008-statement-parsing-in-browser-web-worker.md)).
- **Signature 2 — RLS that is actually enforced on the ORM path.** The Worker's
  login role has no table privileges; every user transaction switches to
  `kmen_user` and sets `app.user_id` / `app.org_id`; policies isolate tenants
  and advisors inside a tenant ([ADR 0004](adr/0004-authorisation-rls-enforced-prisma.md)).
- **Supporting craft:** an explainable set-based matching engine with a safe
  normalisation DSL and rule suggestions ([ADR 0009](adr/0009-matching-engine-sql-with-safe-normalisation.md));
  an immutable period ledger in integer haléře ([ADR 0010](adr/0010-money-and-period-ledger.md));
  legal rules as data with sources ([ADR 0013](adr/0013-legal-rules-as-data.md)).

## 2. Context

```mermaid
flowchart LR
  manager["Office manager / owner<br/>(desktop)"]
  advisor["Advisor<br/>(phone + desktop)"]
  visitor["Demo visitor<br/>(demo account)"]
  kmen["Kmen<br/>commission reconciliation"]
  insurers["Insurers<br/>(statements arrive as files,<br/>outside the system)"]
  claude["Anthropic Claude API<br/>(mapping suggestions, M8)"]
  law["e-Sbírka / zakonyprolidi<br/>(legal sources, linked)"]

  insurers -- "monthly XLSX/CSV<br/>downloaded by the manager" --> manager
  manager -- "imports statements, resolves exceptions,<br/>closes periods, exports claims and payouts" --> kmen
  advisor -- "own book, deadlines, payouts" --> kmen
  visitor -- "tries the live demo" --> kmen
  kmen -- "masked headers + samples" --> claude
  kmen -. "links to rule sources" .-> law
```

## 3. Containers

```mermaid
flowchart TB
  subgraph Browser
    ui["Next.js UI<br/>React 19 Server + Client Components"]
    pw["Parser Web Worker<br/>SheetJS + Papa Parse<br/>(isomorphic parser module)"]
    ui <-- "postMessage<br/>(ArrayBuffer transfer)" --> pw
  end

  subgraph Cloudflare["Cloudflare (Workers Paid)"]
    edge["Edge: TLS, WAF,<br/>Turnstile, Rate Limiting"]
    subgraph W["Worker 'kmen' (OpenNext + custom entry)"]
      fetch["fetch(): pages, server actions,<br/>route handlers, Better Auth"]
      queue["queue(): jobs<br/>(match, rematch, seed)"]
      cron["scheduled(): daily + nightly"]
    end
    hd["Hyperdrive<br/>(pooling, caching DISABLED)"]
    r2[("R2 bucket<br/>kmen-statements (EU)")]
    q[["Queue kmen-jobs<br/>+ DLQ"]]
    aig["AI Gateway<br/>(authenticated)"]
  end

  subgraph Neon["Neon (aws-eu-central-1)"]
    pg[("Postgres 18<br/>schemas: auth, public, app<br/>RLS on every public table")]
  end

  anth["Claude API"]

  ui -- "HTTPS" --> edge --> fetch
  pw -. "chunks via ui" .-> fetch
  fetch -- "pg wire" --> hd --> pg
  queue --> hd
  cron --> hd
  fetch -- "binding put/get" --> r2
  fetch -- "send" --> q --> queue
  cron -- "send" --> q
  fetch -- "@anthropic-ai/sdk<br/>baseURL = gateway" --> aig --> anth
```

## 4. Runtime topology

```mermaid
flowchart LR
  user["User in CZ"] -->|"TLS, ~10 ms"| pop["Cloudflare PoP (Prague)"]
  pop -->|"placement.region = aws:eu-central-1"| worker["Worker isolate<br/>near Frankfurt"]
  worker -->|"Hyperdrive: warm pooled<br/>connections, 1–3 ms per query"| neon["Neon compute<br/>0.25–2 CU, scale-to-zero 5 min"]
  worker --> r2["R2 (EU jurisdiction)"]
  worker --> queue["Queue kmen-jobs"]
  queue -->|"batch ≤ 5, retries 5, DLQ"| consumer["Worker queue() handler<br/>(not placed)"]
  consumer --> neon
  cron["Cron Triggers (UTC)"] --> worker
  worker -->|"M8: mapping suggestion"| aig["AI Gateway"] --> claude["Claude API"]
```

Notes:
- A user request makes 4–6 sequential round trips to Postgres (BEGIN, role and
  context, 1–3 queries, COMMIT); placing the Worker next to Neon keeps that under
  ~15 ms ([ADR 0002](adr/0002-hosting-nextjs-on-workers-via-opennext.md)).
- **Cold start:** after 5 idle minutes Neon suspends; the first query waits
  "a few hundred milliseconds" (longer after > 7 days idle). Budgeted in §11.
- Hyperdrive caching is **disabled** in every environment: RLS context lives in
  session settings invisible to a cache key (threat T-DB-03).

## 5. Module boundaries and folder layout

Feature-based; routes are thin; all database access goes through `src/server`
and feature `server/` modules that take an authenticated context and return DTOs.

```text
worker.ts                      # custom Worker entry: fetch (OpenNext) + queue + scheduled
prisma/
  schema.prisma                # tables, enums, indexes (ADR 0005)
  migrations/                  # Prisma DDL + hand-written SQL (roles, RLS, triggers)
prisma.config.ts               # owner DATABASE_URL for migrate only
src/
  proxy.ts                     # CSP nonce + cookie-presence redirect only (never authorisation)
  app/
    (marketing)/               # landing, legal (rendered per request for the CSP nonce, ADR 0015)
    (auth)/sign-in, sign-up, invite (token in the fragment, ADR 0017)
    app/[orgId]/               # every tenant page; orgId validated as UUID
      overview/ statements/ statements/import/ inbox/ book/ book/[policyId]/
      clients/ deadlines/ periods/ periods/[periodId]/ settings/(members|insurers|agreements|rules|templates)/
    api/
      auth/[...all]/route.ts            # Better Auth
      statements/…, imports/…, files/[fileId]/route.ts
      exports/…, ai/suggest-mapping/route.ts, vitals/route.ts, health/route.ts
  features/
    account/       { components, server }            # sign-in/up forms, language, password (ADR 0016)
    orgs/          { components, server, schemas }   # app shell, members, invitations, sandbox
    statements/    { components, server, schemas }   # library grid, file upload/download
    imports/
      parser/      # ISOMORPHIC: decode, readSheet, locateHeader, mapRows, normalise, validate
      worker/      # parser.worker.ts + typed message protocol
      components/  # dropzone, mapper, preview grid, progress
      server/      # create import, ingest chunk, complete
      schemas/     # MappingSpec, NormalisedRow, chunk payloads (shared zod)
    matching/
      normalise.ts # canonical key + rule DSL (shared browser/server)
      server/      # match-import job (SQL), rule suggester, rematch
    inbox/         { components, server, schemas }
    book/          { components, server, schemas }   # policies
    clients/       { components, server, schemas }
    ledger/        { components, server, schemas }   # periods, close, snapshots, adjustments, exports
    deadlines/     { components, server, schemas }
    legal/         # legal_rules access, notice-date math, Czech holidays (pure, tested)
    ai/            { components, server, schemas }   # mapping suggestion (M8, claude-haiku-5-5)
  server/
    db/            # client.ts (PrismaClient per request), tx.ts (withUserTx), generated/
    auth/          # better-auth.ts (factory), context.ts (getRequestContext), require-role.ts
    security/      # rate-limit, turnstile, origin check, csv-safe, headers/CSP
    jobs/          # producer, consumer router, idempotency (job_runs), cron
    storage/       # r2.ts (put with sha256, streamed get)
    ai/            # anthropic client via gateway, budget
    env.ts         # zod-validated bindings and vars
    money.ts       # bigint ↔ DTO number, rounding (mirrors SQL)
    errors.ts      # typed Result<T, E>, error codes → HTTP/UI
    log.ts         # structured JSON logger (no PII)
  shared/          # isomorphic: keyset cursor, ids, date/money formatting, zod primitives
  styles/tokens.css  # owned by design-director
  i18n/            # cs, en dictionaries
scripts/seed/      # deterministic generator (docs/04)
tests/{unit,component,integration,isolation,e2e}/
perf/{k6,lighthouse,parse-bench}/
```

Dependency rules (enforced by an ESLint boundaries rule in M0):
`app → features → server|shared`; `features/x` may import `features/y/schemas`
only; `server` never imports `features/*/components`; `imports/parser` and
`matching/normalise.ts` import nothing from `server` (they run in the browser).

## 6. Authentication and authorisation

### 6.1 Identity and session

- Better Auth (self-hosted, [ADR 0006](adr/0006-authentication-better-auth.md)),
  tables in schema `auth`, session cookie `HttpOnly; Secure; SameSite=Lax`,
  7 days, no cookie cache.
- `/api/auth/*` sits behind our own `Origin` check and the per-IP `RL_AUTH`
  binding (`src/server/auth/handler.ts`): Better Auth checks `Origin` only when
  cookies are sent. Better Auth is built from its `minimal` entry (no Kysely)
  per request; endpoints Kmen does not use are disabled. The browser calls
  the endpoints with plain `fetch` (ADR 0016).
- `getRequestContext()` (server-only): Better Auth `getSession({ headers })` →
  `{ userId, sessionId }`; for tenant routes also `orgId` from the path (UUID) →
  `requireMembership()` reads the member's role **through RLS** (zero rows →
  404, not 403, so ids do not leak existence).

### 6.2 Who can do what

| Capability | Owner | Manager | Advisor | Enforced in |
|---|---|---|---|---|
| See own memberships / switch org | ✓ | ✓ | ✓ | RLS `memberships_select` |
| Invite, change roles, remove members | ✓ | — | — | app `requireRole('owner')` + RLS |
| Delete organisation (not demo) | ✓ | — | — | app + RLS |
| Insurers, templates, rules (write) | ✓ | ✓ | read insurers only | app + RLS |
| Commission agreements (read/write) | ✓ | ✓ | — | RLS (rates are confidential) |
| Statement library, files, imports | ✓ | ✓ | — | app + RLS |
| Clients and policies | all | all | write **own book only**, cannot reassign; read own book, plus the client of any policy they hold and the policy of a deadline assigned to them (ADR 0021) | RLS `advisor_id = current_advisor_id()` + WITH CHECK; read arms in `clients_select` / `policies_select` |
| Statement lines | all | all | lines matched to own book | RLS on denormalised `advisor_id` |
| Exceptions: read / resolve | all / ✓ | all / ✓ | own book or assigned / only if assigned | RLS |
| Periods: close | ✓ | ✓ | — | app + RLS + trigger |
| Payout snapshots | all | all | own | RLS; no UPDATE/DELETE grants |
| Deadlines | all | all | own book or assigned | RLS |
| Audit log | ✓ | ✓ | — | RLS |
| AI suggestion | ✓ | ✓ | — | app + rate limit + budget |

### 6.3 Keys and roles (least privilege)

- **`kmen_app`** (Hyperdrive login): only `auth.*` tables and read-only
  maintenance functions; cannot read a single domain row without entering the
  user context. **Fails closed.**
- **`kmen_user`**: per-operation grants on domain tables; RLS on every table.
- **Owner role**: migrations only, from CI over a direct connection; never in a
  Worker, never in `wrangler` secrets.
- **No service-role-like key exists at runtime.** Cron and queue jobs act as a
  real user (the actor or the org owner).
- **No R2 S3 keys** in the MVP (binding only). **Anthropic key** only in the
  Worker secret store, only used server-side behind the gateway.

### 6.4 Authorisation layers

1. Edge: Turnstile on sign-up; Rate Limiting per IP (auth: `RL_AUTH` and Better
   Auth's database limiter) and per user (API); `Origin` must equal `APP_URL`
   on every `/api/auth/*` mutation.
2. `src/proxy.ts`: cookie-presence redirect for UX. Not a security boundary.
3. Server action / route handler: zod parse → `getRequestContext()` →
   `requireRole()` → feature server function. Mutating route handlers also check
   `Origin`; server actions rely on Next's origin check + `SameSite=Lax`.
4. `withUserTx`: `SET LOCAL ROLE kmen_user` + context → RLS on every statement.
5. Triggers: same-org references, closed-period lock, append-only tables,
   at-least-one-owner.

## 7. Key flows

### 7.1 Any user request (RLS context)

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant W as Worker (route / action)
  participant A as Better Auth
  participant H as Hyperdrive
  participant P as Postgres
  B->>W: request + session cookie
  W->>A: getSession(headers)
  A->>H: select session by token (as kmen_app, schema auth)
  H->>P: query
  P-->>A: session(userId)
  W->>W: zod-parse input, orgId from path, requireRole()
  W->>H: BEGIN; SET LOCAL ROLE kmen_user; set_config(app.user_id, app.org_id)
  W->>H: feature queries (RLS applies)
  W->>H: COMMIT
  W-->>B: DTO / RSC payload
```

### 7.2 Import a statement (parse in the browser, ingest, match)

```mermaid
sequenceDiagram
  autonumber
  participant U as Manager
  participant UI as UI (main thread)
  participant PW as Parser Worker
  participant W as Worker
  participant R2 as R2
  participant Q as Queue
  participant C as Consumer
  participant DB as Postgres
  U->>UI: drop file(s)
  UI->>UI: SHA-256 of bytes (WebCrypto)
  UI->>W: POST /api/statements {insurerId, period, sha256, size, name}
  W->>DB: upsert statement_files (org, sha256) → fileId
  par original file
    UI->>W: PUT /api/statements/{fileId}/content (raw body)
    W->>W: size ≤ 15 MiB, magic bytes, streamed SHA-256 = declared
    W->>R2: put(key, body, {sha256})
    W->>DB: statement_files.status = stored
  and parse
    UI->>PW: transfer ArrayBuffer + MappingSpec
    PW-->>UI: preview (50 rows) + row errors
  end
  U->>UI: confirm import
  UI->>W: POST /api/imports {fileId, templateId, rowCount, chunkCount, amountTotal, idempotencyKey}
  W->>DB: insert statement_imports (or return existing by idempotencyKey)
  loop chunks of 2,000 rows (2 in flight)
    PW-->>UI: chunk n
    UI->>W: PUT /api/imports/{id}/chunks/{n} (Idempotency-Key)
    W->>W: zod-validate rows, recompute policy_key with insurer rules
    W->>DB: insert lines ON CONFLICT (import_id, line_no) DO NOTHING; insert import_chunks
    W-->>UI: 200 {received} (replay → same answer)
  end
  UI->>W: POST /api/imports/{id}/complete
  W->>DB: verify chunk count, row count, amount total; status = matching; job_runs(match:{id}:{rulesVersion})
  W->>Q: send {jobId, type: match_import, orgId, actorUserId}
  W-->>UI: 202
  Q->>C: deliver
  C->>DB: claim job; withUserTx(actor): steps 1–8 (ADR 0009); status = ready
  loop every 1–2 s, ≤ 60 s
    UI->>W: GET /api/imports/{id} (ETag)
    W-->>UI: 304 / progress / ready {matched %, exceptions by kind}
  end
```

### 7.3 "Make it a rule" with optimistic UI

```mermaid
sequenceDiagram
  autonumber
  participant U as Manager
  participant UI as Inbox (client)
  participant W as Server action
  participant DB as Postgres
  participant Q as Queue / Consumer
  U->>UI: Accept suggestion "strip prefix LP-" on a group of 140
  UI->>UI: useOptimistic: group shows "applying…", counters animate down
  UI->>W: createRuleFromGroup({insurerId, groupKey, op, arg, expectedCount})
  W->>DB: withUserTx: insert normalization_rules; insurers.rules_version += 1;<br/>audit_events(rule.create); job_runs(rematch:{insurerId}:{version})
  W->>Q: send rematch_insurer
  W-->>UI: {ruleId, jobId}
  Q->>DB: recompute policy_key for unmatched lines of the insurer's open periods; re-run matching
  UI->>W: poll job → ready
  UI->>UI: router.refresh(): group gone; on failure → rollback + toast with reason
```

### 7.4 Close a period

```mermaid
sequenceDiagram
  autonumber
  participant U as Manager
  participant W as Server action closePeriod
  participant DB as Postgres
  U->>W: closePeriod({periodId, expectedVersion, writeOffOpen: false})
  W->>DB: withUserTx: SELECT period FOR UPDATE; check version and status = open
  W->>DB: count open exceptions for the period → > 0 and no write-off → typed error
  W->>DB: per-advisor totals (lines + clawbacks + adjustments) × split in force
  W->>DB: INSERT payout_snapshots; UPDATE periods SET status = closed, version + 1; audit_events
  W-->>U: snapshot DTOs
  Note over DB: from now on the period-lock trigger rejects writes to its lines, exceptions and adjustments
```

## 8. Data model

Full schema: [`prisma/schema.prisma`](../prisma/schema.prisma); policies, roles,
functions and triggers: the hand-written parts of
[`prisma/migrations/`](../prisma/migrations/); domain arithmetic and seed data:
[`docs/04-domain-and-seed-data.md`](04-domain-and-seed-data.md).

```mermaid
erDiagram
  USERS ||--|| PROFILES : "id = id"
  USERS ||--o{ SESSIONS : has
  PROFILES ||--o{ MEMBERSHIPS : has
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  ORGANIZATIONS ||--o{ INVITATIONS : issues
  ORGANIZATIONS ||--o{ ADVISORS : employs
  ADVISORS ||--o{ ADVISOR_SPLITS : "effective-dated"
  MEMBERSHIPS }o--o| ADVISORS : "advisor identity"
  ORGANIZATIONS ||--o{ INSURERS : "works with"
  INSURERS ||--o{ COMMISSION_AGREEMENTS : "rates per product line"
  INSURERS ||--o{ MAPPING_TEMPLATES : layouts
  INSURERS ||--o{ NORMALIZATION_RULES : "policy-number DSL"
  ADVISORS ||--o{ CLIENTS : "primary advisor"
  CLIENTS ||--o{ POLICIES : holds
  INSURERS ||--o{ POLICIES : underwrites
  ADVISORS ||--o{ POLICIES : manages
  INSURERS ||--o{ STATEMENT_FILES : sends
  STATEMENT_FILES ||--o{ STATEMENT_IMPORTS : "parsed as"
  STATEMENT_IMPORTS ||--o{ IMPORT_CHUNKS : receipts
  STATEMENT_IMPORTS ||--o{ STATEMENT_LINES : contains
  POLICIES |o--o{ STATEMENT_LINES : "matched to"
  STATEMENT_IMPORTS ||--o{ EXCEPTIONS : produces
  STATEMENT_LINES |o--o{ EXCEPTIONS : about
  POLICIES |o--o{ EXCEPTIONS : about
  ORGANIZATIONS ||--o{ PERIODS : months
  PERIODS ||--o{ PAYOUT_SNAPSHOTS : "closed into"
  ADVISORS ||--o{ PAYOUT_SNAPSHOTS : paid
  PERIODS ||--o{ ADJUSTMENTS : corrections
  POLICIES |o--o{ DEADLINE_ACTIONS : "renewal window state"
  ORGANIZATIONS ||--o{ JOB_RUNS : background
  ORGANIZATIONS ||--o{ AUDIT_EVENTS : "append-only"
  LEGAL_RULES }o..o{ POLICIES : "notice dates computed from"
```

Integrity rules beyond the diagram:
- **Tenant-consistent references:** required intra-tenant FKs are composite
  `(org_id, x_id) → (org_id, id)`; optional ones are guarded by a same-org
  trigger. A row can never point at another tenant's row, even through a bug.
- `statement_lines (import_id, line_no)` unique → chunk replays are no-ops;
  `exceptions (org_id, dedupe_key)` unique → re-matching is idempotent;
  `statement_files (org_id, sha256)` unique → same file twice = one file;
  `statement_imports (org_id, idempotency_key)` unique → create is retry-safe.
- `policies (org_id, insurer_id, policy_key)` unique → the match key.

### 8.1 Query patterns and their indexes

| Query (hot path) | Index | Budget (DB time, load-test data) |
|---|---|---|
| Match lines to policies by key | `policies (org_id, insurer_id, policy_key)` unique | part of ≤ 5 s / 10k lines |
| Re-match only what is unmatched | partial `statement_lines (import_id, match_status) WHERE match_status <> 'matched'` | — |
| Duplicate lines across imports | `statement_lines (org_id, insurer_id, content_hash)` | — |
| Missing payments: matched lines per policy and period | `statement_lines (org_id, policy_id, period)` | — |
| Inbox group counts | partial `exceptions (org_id, kind, group_key) WHERE status = 'open'` | ≤ 30 ms |
| Inbox list page (keyset) | `exceptions (org_id, status, created_at desc, id)` | ≤ 15 ms |
| "Assigned to me" / advisor scope | `exceptions (org_id, assignee_id, status)`, `(org_id, advisor_id, status)` | ≤ 15 ms |
| Book page, default sort (keyset) | `policies (org_id, updated_at desc, id)` | ≤ 25 ms |
| Book filters | `policies (org_id, advisor_id, status)`, `(org_id, insurer_id, product_line)` | ≤ 25 ms |
| Renewal windows ≤ N days | partial `policies (org_id, notice_deadline) WHERE status = 'active' AND notice_deadline IS NOT NULL` | ≤ 20 ms |
| Client search (typo-tolerant) | GIN `clients (display_name gin_trgm_ops)` | ≤ 40 ms |
| Statement lines view (keyset) | `statement_lines (org_id, period, id)` | ≤ 25 ms |
| Advisor payouts | `statement_lines (org_id, advisor_id, period)`; `payout_snapshots (period_id, advisor_id)` | ≤ 30 ms |
| Statement library grid | `statement_files (org_id, period, insurer_id)` | ≤ 10 ms |
| Deadline actions list | `deadline_actions (org_id, status, due_on)` | ≤ 10 ms |
| Audit log | `audit_events (org_id, created_at desc)` | ≤ 20 ms |

Every policy predicate filters on `org_id` (leading column of every index) and
`advisor_id` where scoped. `EXPLAIN (ANALYZE, BUFFERS)` output for each row is
recorded next to the index in `docs/perf/queries.md` (M9).

**Pagination:** keyset only. Cursor = base64url of `[sortValue, id]`, zod-validated,
signed with an HMAC so it cannot be forged into another sort.

## 9. API surface

Conventions: every input is a zod schema in the feature's `schemas/`; every
response is a DTO (no Prisma types leak); errors are typed
(`{ ok: false, code: 'VERSION_CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN' |
'VALIDATION' | 'PERIOD_CLOSED' | 'RATE_LIMITED' | …, fieldErrors? }`); ids are
UUIDs; money in DTOs is `number` (haléře, safe integer asserted).

### 9.1 Route handlers (JSON or binary)

**As built in M2 (2026-12-09).** Routes without a JSON body (`content`,
`chunks`, `complete`, `GET` status and files) take the organisation as
`?orgId=`; every statement and import route runs `gateManager`
(`src/server/http/api-gate.ts`): Origin → session (401) → manager of that
organisation (404 otherwise) → `RL_INGEST` per user (429). `POST
/api/statements` also returns `duplicate: { uploadedAt, importId } | null`;
`POST /api/imports` also takes `skippedRowCount`. Until matching lands (M3),
`complete` answers `200 { status: 'received', rowCount, amountTotalMinor }`;
`409 { code: 'CHUNKS_MISSING', missingChunks }` and `422 { code:
'TOTALS_MISMATCH', declared, received }` are as specified. A replayed chunk
with a different body answers `409 CHUNK_MISMATCH`. File ids are random UUID
v4 and part of the R2 key `org/{orgId}/statements/{fileId}/{sha256}.{ext}`.
The policy-key normaliser is `src/shared/policy-key.ts` (worker and server).

| Method & path | Who | Purpose | Contract (zod sketch) |
|---|---|---|---|
| `GET/POST /api/auth/[...all]` | public | Better Auth: sign-up (header `x-captcha-response`), sign-in, sign-out, session, change password; other endpoints disabled | Better Auth's own; mutations need `Origin` = `APP_URL` (403) and pass `RL_AUTH` (429 + `Retry-After`) |
| `POST /api/statements` | manager | Register a file before upload | `{ orgId: uuid, insurerId: uuid, period: isoMonth, originalName: string.max(200), fileKind: enum(xlsx,csv), sizeBytes: int.min(1).max(15_728_640), sha256: hex64 }` → `{ fileId, status, alreadyStored: boolean }` |
| `PUT /api/statements/{fileId}/content` | manager | Upload the original (raw body) | headers `Content-Type ∈ allowlist`, `Content-Length ≤ 15 MiB` → `{ status: 'stored' }` |
| `GET /api/files/{fileId}` | manager | Download original | streams with `Content-Disposition: attachment` |
| `POST /api/imports` | manager | Create an import | `{ orgId, fileId: uuid, mappingTemplateId: uuid.nullable, encoding: enum(utf-8,windows-1250).nullable, declaredRowCount: int.max(200_000), declaredChunkCount: int.max(100), declaredAmountMinor: int, idempotencyKey: uuid }` → `{ importId, status, receivedChunks: int[] }` |
| `PUT /api/imports/{importId}/chunks/{n}` | manager | Ingest ≤ 2,000 rows | header `Idempotency-Key: string.max(140)`; body `{ rows: NormalisedRow[].min(1).max(2000) }` where `NormalisedRow = { lineNo: int.positive, kind: LineKind, policyNumberRaw: string.max(60), clientNameRaw?: string.max(200), productRaw?: string.max(100), vehicleRef?: string.max(40), lineDate?: isoDate, premiumBaseMinor?: int, amountMinor: int, monthsInForce?: int.max(600), raw: record.max(2 KB) }` → `{ received: int, duplicate: boolean }`; body ≤ 1 MiB |
| `POST /api/imports/{importId}/complete` | manager | Close upload, enqueue matching | `{}` → `202 { jobId }` or `409 { missingChunks: int[] }` / `422 { code: 'TOTALS_MISMATCH' }` |
| `GET /api/imports/{importId}` | manager | Status for polling | `ETag`; → `{ status, receivedChunks, progress?: { step, done, total }, summary?: { matched, total, exceptionsByKind } }` |
| `GET /api/exports/claims?insurerId&period` | manager | Claim list CSV | CSV, formula-safe, audited |
| `GET /api/exports/payouts/{periodId}` | manager | Payout CSV from snapshots | CSV, audited |
| `POST /api/ai/suggest-mapping` | manager | Mapping suggestion (M8) | `{ orgId, insurerId, headerRows: string[][].max(3), sampleRows: string[][].max(10), columnCount: int.max(40) }` (≤ 16 KB) → `{ mapping: MappingSpec, confidence: Record<field, 'high'|'medium'|'low'> }` |
| `POST /api/vitals` | any | Web-vitals beacon (10 % sample) | `{ name: enum(LCP,INP,CLS,TTFB), value: number, route: string.max(100) }` |
| `GET /api/health` | public: liveness only, **never touches the database**; with header `x-health-token` (compared in constant time with the `HEALTH_CHECK_TOKEN` secret): also a DB round trip through Hyperdrive as `kmen_app` → `kmen_user` under RLS (no data) | Smoke tests; the public form exists so external pingers cannot keep Neon awake (T-DOS-03) | public `{ ok: true, version }`; with a valid token `{ ok, db: 'up'|'down', version }` (503 when down); wrong or unconfigured token `401 { ok: false }` |

### 9.2 Server actions (all re-authorise inside)

| Action | Who | Input (zod sketch) | Notes |
|---|---|---|---|
| `createOrganization` | user | `{ name: string.min(2).max(120), kind: enum(standard,sandbox) }` | `app.create_organization()`; sandbox → enqueue `seed_sandbox` |
| `createInvitation` / `revokeInvitation` | owner | `{ role: enum(manager,advisor), advisorId?: uuid, newAdvisorName?: string.max(120), label?: string.max(80) }` | returns the link once; stores SHA-256; `label` ("Pro koho") is shown only to owners |
| `acceptInvitation` | user | `{ token: string.length(43) }` | `app.accept_invitation(sha256(token))`; the page first shows `app.invitation_preview(sha256(token))`, read by the login role because the visitor may have no account yet |
| `updateMemberRole` / `removeMember` | owner | `{ membershipId: uuid, role? }` | trigger keeps an owner |
| `issuePasswordResetLink` | owner | `{ membershipId: uuid }` | `app.issue_password_reset()`: only for members whose every organisation the caller owns; 24 h, single use, `/reset-password#<token>`; `RL_AUTH` per owner ([ADR 0017](adr/0017-owner-issued-password-reset-links.md)) |
| `previewPasswordReset` / `resetPassword` | public (link holder) | `token: string.length(43)`; `{ token, password: string.min(12).max(128) }` | login role through `app.password_reset_preview()` / `app.consume_password_reset()`: new Better Auth hash, all sessions deleted, audit event; `RL_AUTH` per IP |
| `upsertInsurer`, `upsertAgreement`, `saveMappingTemplate` | manager | entity schemas; `MappingSpec` shared with the parser | template versioned |
| `createPolicy` / `updatePolicy` | manager, advisor (own) | `PolicyInput` with cross-field refinements; `{ id, version, patch }` for edits | optimistic; `VERSION_CONFLICT` returns the current row |
| `bulkAssignAdvisor` | manager | `{ policyIds: uuid[].max(1000), advisorId: uuid }` | one statement |
| `createClient` / `updateClient` | manager, advisor (own) | `ClientInput` (IČO checksum) | |
| `resolveExceptions` | manager, assignee | `{ items: { id: uuid, version: int }[].max(1000), resolution: ExceptionResolution, note?: string.max(500) }` | returns `{ updated: id[], conflicts: { id, current }[] }` for honest rollback |
| `assignExceptions` / `snoozeExceptions` | manager | `{ ids: uuid[].max(1000), assigneeId?: uuid, until?: isoDate }` | |
| `confirmSuggestedMatches` | manager | `{ ids: uuid[].max(1000) }` | sets `fuzzy_confirmed` |
| `matchLineManually` | manager | `{ lineId: uuid, policyId: uuid }` | same-org trigger as backstop |
| `createRuleFromGroup` | manager | `{ insurerId: uuid, groupKey: string.max(200), op: NormalizationOp, arg?: string.max(16), expectedCount: int }` | enqueues `rematch_insurer` |
| `closePeriod` | manager | `{ periodId: uuid, expectedVersion: int, writeOffOpen: boolean }` | §7.4 |
| `createAdjustment` | manager | `{ periodId, advisorId, policyId?, amountMinor: int, reason: string.min(3).max(500), referencesSnapshotId? }` | open period only |
| `upsertDeadlineAction` | manager, advisor (own) | `{ kind, subjectKey, dueOn, status, assigneeId?, snoozedUntil?, note?, version? }` | lazily created |
| `saveView` / `deleteView` | user | `{ screen, name: string.max(60), state: ViewState[screen], isShared }` | |
| `changePassword` | user (not demo) | Better Auth API | |

Client components on the entry pages (sign-in, sign-up, invitation, new
organisation, password reset) receive server-rendered copy as props and ship
no next-intl client runtime (ADR 0016, update).

No MCP server in the MVP.

## 10. Caching, background jobs, realtime, idempotency

- **Caching:** none in Hyperdrive (disabled), none in Next (no Cache Components,
  no ISR). Static assets are immutable and cached at the edge. Client: the
  book's total-count query is memoised per filter for 30 s; RSC payloads are not
  cached. Read-after-write consistency everywhere.
- **Background jobs:** Queues + Cron ([ADR 0011](adr/0011-background-jobs-queues-and-cron.md)).
  Message = ids only. `job_runs.idempotency_key` + claim-by-update make
  redelivery harmless; jobs heartbeat every step; Cron re-enqueues stale jobs.
- **Realtime:** none in the MVP; import status by polling with `ETag`; other
  users' changes on navigation/focus. Later: a Durable Object per organisation.
- **Idempotency summary:** file register (sha256), import create
  (idempotencyKey), chunks (import_id, line_no) + `import_chunks` PK, complete
  (status check under row lock), jobs (job_runs), exceptions (dedupe_key),
  close period (version + status under row lock), bulk actions (per-row version).

## 11. Non-functional requirements

### 11.1 Performance budgets

| Area | Target | How measured |
|---|---|---|
| LCP (p75) | ≤ 2.5 s mobile, ≤ 1.5 s desktop (landing); ≤ 2.5 s mobile, ≤ 1.8 s desktop (inbox, book) | Lighthouse CI on preview (mobile + desktop presets), field beacon |
| INP (p75) | ≤ 200 ms field; lab: select-all 1,000 rows + bulk action ≤ 100 ms, filter keystroke ≤ 100 ms | Playwright + Event Timing, field beacon |
| CLS | ≤ 0.05 | Lighthouse, field |
| TTFB, warm (CZ) | ≤ 600 ms p75 on app routes | field beacon, k6 |
| First-load JS (gzip) | landing, sign-in **≤ 160 KiB ceiling** (see below); app shell + inbox ≤ 190 KB; book ≤ 200 KB; import ≤ 210 KB; **parser worker ≤ 300 KB, lazy** | Playwright measures the JS each route loads (`tests/e2e/budgets.spec.ts`; Next.js 16 no longer reports per-route sizes) and CI fails above the ceiling; size-limit for the parser worker chunk (M2.7) |
| Main thread during import | no long task > 50 ms | Playwright trace on the 11-file fixture |
| Parse throughput | 50k rows (11 files, ~6 MB): **target ≤ 3.0 s**, ≤ 2.0 s on an M1-class laptop; on the shared GitHub runner a **hard ceiling of 4.5 s** (see below) | `import.spec.ts` › parse budget in Playwright: fails above 3.0 s locally, above 4.5 s in CI; the time is printed on every run |
| Virtualised tables | ≤ 60 rows in the DOM; no long task > 50 ms while scrolling 7,000 rows | Playwright trace |
| API p95 (warm, k6 from EU) | reads ≤ 200 ms; mutations ≤ 350 ms; bulk 1,000 ≤ 800 ms; chunk (2,000 rows) ≤ 1,000 ms; import status ≤ 120 ms; sign-in ≤ 600 ms | k6 thresholds per tag |
| Worker CPU per request (p95) | ≤ 50 ms; chunk ≤ 150 ms; sign-in ≤ 300 ms | Workers observability |
| Jobs | match 10k-line file ≤ 8 s enqueue→ready; 11-file demo month ≤ 15 s; sandbox seed ≤ 60 s | job_runs timestamps |
| DB time | §8.1 per query; matching ≤ 5 s / 10k lines | `EXPLAIN (ANALYZE, BUFFERS)` on the load-test branch |
| Cold start | first request after ≥ 6 min idle: TTFB ≤ 2.5 s (Neon wake + isolate) | k6 `cold_probe` scenario, reported separately from p95 |
| Worker bundle | **≤ 7 MiB gzip** (Workers Paid limit 10 MiB; see [ADR 0020](adr/0020-worker-bundle-budget.md)) | `npm run check:worker-size` in CI |

The auth pages meet the ceiling with native controls, plain links and fetch
to Better Auth ([ADR 0016](adr/0016-auth-pages-light-client.md)); measured
numbers per milestone are in `docs/perf/baseline.md`.

**Why the parse budget has a CI ceiling (decided 2026-12-17).** The target
stays 3.0 s from file pick to the last preview. The hosted GitHub runner
(4 vCPU, shared with workerd and a second Playwright worker) does not hold it
reliably: the same build measured 3,681 / 3,245 ms on 2026-12-16 and, after
the parser got two pre-warmed workers and faster row mapping, passed twice
and then measured 3,825 / 3,035 ms on 2026-12-17 — the spread between runs
(≈ 0.8 s) is the runner's load, not the code. Locally the same test takes
≈ 0.4 s. CI therefore fails only above **4.5 s** (target + 50 %), which still
catches a real regression, while every run prints the measured time
(`parse-ms`) so drift towards the ceiling stays visible. Local runs keep the
3.0 s gate.

**Why 160 KiB for the landing and sign-in (decided 2026-12-08, after M0).** The
original 120 KB target is below the framework floor: Next.js 16.5 + React 19.3
load **≈ 133 KiB gzip** (React DOM, the App Router runtime, the Turbopack
runtime) before any application code (measured in M0, `docs/perf/baseline.md`).
The ceiling is that floor plus **≤ 27 KiB of our own code** (next-intl's client
runtime, the pages' client components), so it constrains exactly the part we
control. It is a hard ceiling, not a target: CI fails above it. Upgrades that
move the floor are re-measured and recorded in `docs/perf/baseline.md`.

### 11.2 Load test target (k6, against the preview deployment + `loadtest` Neon branch)

- **Data:** 1 org with 10,000 policies and ~200k lines; 50 sandbox-size orgs;
  60 users (each VU signs in once and reuses its cookie).
- **Scenario `steady`:** ramp 2 min → **50 requests/s for 10 min** (constant
  arrival rate), up to **150 VUs**. Mix: 70 % reads (inbox page, group counts,
  book page with filters, policy detail, deadlines), 20 % mutations (bulk resolve
  50, inline policy edit, assign), 10 % ingestion (create import, 5 chunks of
  2,000 rows, complete, poll until ready).
- **Scenario `spike`:** 100 requests/s for 60 s; p95 may double; no 5xx.
- **Scenario `cold_probe`:** after 6 idle minutes, 1 request; record TTFB.
- **Thresholds:** `http_req_failed < 0.5 %` (429s from our own limiter counted
  separately and expected to be 0 at these per-user rates); p95 per tag as in
  §11.1; matching jobs complete within 30 s at the 10 % ingest rate.
- **Neon:** autoscaling 0.25–2 CU during the run; record CU usage.
- Run only with the user's OK; results in `docs/perf/load-test.md`.

### 11.3 Capacity and cost (free tiers verified 2026-12-08)

| Service | Plan | Our use | Limit that matters |
|---|---|---|---|
| Cloudflare Workers | **Paid, $5/month (decided 2026-12-08)** | ≪ 10M requests, ≪ 30M CPU-ms | 30 s CPU, 128 MB |
| Hyperdrive | included | unlimited queries on Paid | 60 s max query |
| Queues | included (1M ops/month on Paid) | ~10k ops/month | 128 KB message |
| R2 | free | < 1 GB | 10 GB-month, 1M A / 10M B ops |
| Neon | Free | ~450 MB, < 30 CU-h/month typical | 1 GB/project, 100 CU-h/project/month, 5 GB egress |
| Claude API (M8, `claude-haiku-5-5`) | pay-as-you-go | ~$0.001 per suggestion; ≤ $10/month hard cap in app | Console spend limit |
| **Total** | | **≈ $5/month** (+ cents of AI usage, capped at $10) | |

Neon limit breach → compute suspended until next month (SQLSTATE `53000`):
the deep health check reports `db: down`, the app shows the "out of capacity" system page, and the README explains the demo's free-tier nature.

Storage is bounded in the database (ADR 0022): a standard organisation holds
at most 50,000 statement lines (1,000 files, 200 MiB in R2), a user at most
3 standard organisations and 100,000 lines across them, and a new import
anywhere but the shared demo is refused while the database plus the import's
worst case (4,400 B per line) would pass 80 % of the 1 GiB plan. A typical
line costs ≈ 1,360 B with its indexes (docs/perf/baseline.md). The daily
self-check alarms at 70 %.

### 11.4 Availability, durability, privacy

- Best-effort availability; Neon Free keeps 6 h of restore history and allows one
  manual snapshot (taken before each production migration).
- Personal data: client names, optional e-mail/phone, company IČO; no birth
  numbers, no addresses. EU regions for Postgres (Frankfurt) and R2 (EU
  jurisdiction). Organisation deletion removes all its rows and files.

## 12. Observability

- **Logs:** Workers Logs (`observability.enabled`), structured JSON from
  `src/server/log.ts`: `ts, level, requestId (cf-ray), route, status, durationMs,
  dbMs, userId, orgId, jobId, code`. **Never** names, amounts, cell contents,
  tokens or cookies. Errors carry a stable `code` and a fingerprint.
- **Traces of DB time:** `Server-Timing: db;dur=…, app;dur=…` on preview only.
- **Metrics (from logs + tables):** rows parsed/s (client beacon), ingest
  chunks/s, match rate per import, exceptions by kind, job durations and retries,
  DLQ depth, rate-limit hits, sign-in failures, AI calls/tokens/cost
  (`ai_usage`), web vitals (beacon).
- **Audit:** `audit_events` for sign-in failures (aggregated), membership
  changes, period close, exports, rule creation, file downloads, AI calls.
- **Alerts (MVP):** a daily Cron self-check logs an `ERROR` if the DLQ is
  non-empty, any job is `dead`, or Neon returned `53000` — visible in Workers
  Logs; e-mail alerts later.

## 13. Environments and configuration

| Environment | Worker | Database | Hyperdrive | R2 bucket | Queue | Deployed by |
|---|---|---|---|---|---|---|
| local | `next dev` (+ `opennextjs-cloudflare preview` for the real runtime) | Docker `postgres:18` | local connection string | Miniflare local | Miniflare local | developer |
| CI | — | `postgres:18` service container | — | — | — | GitHub Actions |
| preview | `kmen-preview` (`https://kmen-preview.bohdan-herman.workers.dev`) | Neon branch `preview` | `kmen-preview` (caching off) | `kmen-statements-preview` | `kmen-jobs-preview` | push to `main` |
| production | `kmen` (`https://kmen.bohdan-herman.workers.dev`, or a custom domain later) | Neon branch `production` (the project's default branch) | `kmen-prod` (caching off) | `kmen-statements` | `kmen-jobs` | manual workflow / tag, with approval |

### 13.1 Configuration inventory

| Name | Kind | Where it lives | Secret | Purpose |
|---|---|---|---|---|
| `HYPERDRIVE` | binding | `wrangler.jsonc` (id per env) | no (id) | Postgres via Hyperdrive; the connection string with `kmen_app`'s password lives inside the Hyperdrive config |
| `STATEMENTS` | R2 binding | `wrangler.jsonc` | no | statement files |
| `JOBS` | Queue producer + consumer | `wrangler.jsonc` | no | background jobs |
| `RL_AUTH`, `RL_API`, `RL_INGEST`, `RL_AI` | Rate Limiting bindings | `wrangler.jsonc` | no | per-IP / per-user limits |
| `ASSETS`, `WORKER_SELF_REFERENCE` | bindings | `wrangler.jsonc` | no | OpenNext |
| `APP_ENV` | var | `wrangler.jsonc` | no | `local` / `preview` / `production` |
| `APP_URL` (= Better Auth base URL) | var | `wrangler.jsonc` | no | origin checks, links |
| `TURNSTILE_SITE_KEY` | runtime var (decided in M1 instead of a build-time `NEXT_PUBLIC_` var: one build serves every environment) | `wrangler.jsonc` vars per env / `.dev.vars` (Cloudflare's test key locally) | no | Turnstile widget on `/sign-up` |
| `TURNSTILE_SECRET_KEY` | secret | `wrangler secret put` / `.dev.vars` | **yes** | siteverify |
| `BETTER_AUTH_SECRET` | secret | `wrangler secret put` / `.dev.vars` (generated locally; CI generates one per run) | **yes** | session signing |
| `HEALTH_CHECK_TOKEN` | secret, optional | generated per deploy by the deploy workflow (`openssl rand -hex 32` → `wrangler secret put`); `.dev.vars` locally; unset = deep check disabled | **yes** (short-lived) | enables the deep `/api/health` check; nobody stores it — the next deploy replaces it |
| `DEMO_ACCOUNT_PASSWORD` | secret, optional | `wrangler secret put` / `.dev.vars` (CI generates one per run) | low (shared demo accounts only), never shown: the sign-in page's demo buttons sign in server-side (ADR 0019) | nightly demo reset (sets the demo accounts' password), `/api/demo/sign-in`; unset = no demo panel and no reset |
| `AI_MAPPING_ENABLED`, `AI_MONTHLY_BUDGET_USD`, `AI_MODEL` | vars | `wrangler.jsonc` | no | feature flag, budget, model id |
| `AI_PROVIDER` | var | `.dev.vars` (unset in `wrangler.jsonc`, so deployments use the default) | no | `anthropic` (default) or `fake` — a deterministic local model for development and e2e; `fake` is rejected when `APP_ENV=production` (`src/server/ai/env.ts`) |
| `AI_GATEWAY_BASE_URL` | var | `wrangler.jsonc` | no | `https://gateway.ai.cloudflare.com/v1/{account}/{gateway}/anthropic` |
| `AI_GATEWAY_TOKEN` | secret | `wrangler secret put` | **yes** | `cf-aig-authorization` |
| `ANTHROPIC_API_KEY` | secret | `wrangler secret put` | **yes** | Claude API (M8) |
| `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` | env | developer shell (optional; overrides `localConnectionString` in `wrangler.jsonc`) | local only | local Postgres for the binding |
| `DATABASE_URL_OWNER` | secret | GitHub environment secrets (preview, production), scoped to the migrate step; `.env.db` locally (never `.env`: Next/OpenNext/Wrangler bundle it) | **yes** | `prisma migrate deploy` (direct, owner) |
| `DATABASE_URL_APP` | test only | `.env.db` locally, CI job env | local only | integration tests of the `kmen_app` path |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | secrets | GitHub environment secrets | **yes** | `wrangler deploy` |
| `NEON_API_KEY`, `NEON_PROJECT_ID` | secrets | GitHub secrets (optional) | **yes** | create/delete the `loadtest` branch |

`.env.db.example` and `.dev.vars.example` hold no secrets. All runtime config is
parsed by `src/server/env.ts` with zod at startup of each request context;
missing config fails fast with a clear error.

## 14. Security summary

Full model: [docs/security/threat-model.md](security/threat-model.md). Highlights:
deny-by-default database roles; RLS on every table and on the ORM path; Hyperdrive
caching off; composite tenant FKs; no runtime bypass key; server re-validates
everything the browser parsed; no user regex; CSV exports formula-safe; strict
CSP with nonces (`worker-src 'self'`); Turnstile + rate limits; Better Auth ≥
1.7.30 pinned; SheetJS from the official CDN (never npm `xlsx` 0.18.5); Papa Parse
≥ 5.7.1; secrets only in Cloudflare/GitHub secret stores; gitleaks, `npm audit`,
CodeQL in CI. Target: OWASP ASVS 5.0 level 2.

## 15. Testing strategy (summary; details per milestone in the roadmap)

- **Unit (Vitest):** parser (number/date/sign/encoding, property-based with
  fast-check 4.x), normalisation DSL, rule suggester, money rounding, notice-date
  math with Czech holidays, clawback methods (property tests vs SQL twins).
- **Component (Vitest + Testing Library):** mapper, inbox list with keyboard,
  bulk bar, optimistic rollback, grid selection.
- **Integration (real Postgres 18):** data layer through `withUserTx`; RLS
  policies; triggers; matching on fixtures; idempotent ingest/replay.
- **Tenant-isolation suite (mandatory):** for every table × operation × role:
  user A in org X cannot list/read/update/delete org Y's rows; advisor A cannot
  see advisor B's book — via server actions/routes **and** via raw SQL as
  `kmen_app` with A's context; `kmen_app` without context gets `permission denied`.
- **E2E (Playwright, desktop + phone profile):** the demo script; axe on every
  page; visual snapshots of hero screens; security-header assertions.
- **Perf:** parse benchmark, bundle size limits, Lighthouse CI, k6 (on request).

## 16. How this maps to AWS

Every piece has a direct AWS counterpart and the domain code does not change:
Neon Postgres → **Amazon RDS for PostgreSQL or Aurora PostgreSQL** (same roles,
RLS policies and migrations; RDS Proxy plays Hyperdrive's pooling role); the
Worker running Next.js → **Lambda (via OpenNext's AWS adapter) behind CloudFront,
or ECS Fargate**; R2 → **S3** (EU region, bucket policy + IAM role instead of a
binding; presigned URLs identical in shape); Cloudflare Queues → **SQS** with a
DLQ; Cron Triggers → **EventBridge Scheduler**; Rate Limiting + Turnstile → **AWS
WAF rate-based rules + a CAPTCHA action**; AI Gateway → direct Claude API or
**Amazon Bedrock**; Workers Logs → **CloudWatch Logs**. Better Auth and Prisma are
runtime-agnostic.

## 17. Verified platform facts and versions (2026-12-08)

| Item | Version / fact | Source |
|---|---|---|
| Next.js | 16.5.x latest; `proxy.ts` is Node-runtime; edge not supported in proxy; Turbopack default; `next lint` removed | [Next 16 upgrade](https://nextjs.org/docs/app/guides/upgrading/version-16), [releases](https://github.com/vercel/next.js/releases/latest) |
| `@opennextjs/cloudflare` | 1.20.20; `proxy.ts` experimental; Cache Components not fully supported | [OpenNext](https://opennext.js.org/cloudflare), [#1318](https://github.com/opennextjs/opennextjs-cloudflare/issues/1318) |
| Workers | Free 10 ms CPU; Paid $5, 30 s CPU (≤ 5 min); 128 MB; 64 MiB bundle | [limits](https://developers.cloudflare.com/workers/platform/limits/) |
| Hyperdrive | transaction pooling; caching on by default (disable); 60 s max query | [query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/) |
| Queues | 128 KB message; on Free since 2026-02-04; DLQ | [limits](https://developers.cloudflare.com/queues/platform/limits/) |
| Rate Limiting binding | period 10 or 60 s; approximate, per location | [docs](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) |
| Prisma | 7.10.1 stable (pin; CLI `latest` is 8.0.0-rc) | [release status](https://prisma.io/docs/orm/release-status?view=full) |
| Neon | Free: 1 GB/project, 100 CU-h, scale-to-zero 5 min (fixed), PG 18 default | [plans](https://neon.com/docs/introduction/plans) |
| Better Auth | 1.7.30 (fixes through GHSA batch of 2026-11-03) | [npm](https://www.npmjs.com/package/better-auth), [advisories](https://github.com/better-auth/better-auth/security/advisories) |
| R2 | free 10 GB-month; EU jurisdiction; presign needs S3 keys | [pricing](https://developers.cloudflare.com/r2/pricing/) |
| SheetJS CE | 0.20.3 from cdn.sheetjs.com | [install](https://docs.sheetjs.com/docs/getting-started/installation/frameworks) |
| Papa Parse | ≥ 5.7.1 | [advisory](https://github.com/advisories/GHSA-2m3w-6mh6-8j3w) |
| TanStack Table / Virtual | 9.3.1 / 3.14.x | [table](https://tanstack.com/table/latest), [virtual](https://tanstack.com/virtual/latest) |
| k6 | 2.4.0 (TypeScript native) | [releases](https://github.com/grafana/k6/releases) |
| fast-check | 4.11.0 | [npm](https://www.npmjs.com/package/fast-check) |
| Claude | `claude-haiku-5-5` ($0.10/$0.50 per MTok for prompts ≤ 100K tokens), adaptive thinking with `effort`, structured outputs via `output_config.format`, no server-side refusal fallback | bundled `claude-api` skill |

**Pinned in M0 (2026-12-08, exact versions in `package.json`):** Next.js 16.5.1,
React 19.3.1, TypeScript 6.0.3 (TypeScript 7 is not supported by
typescript-eslint/eslint-config-next yet), Tailwind CSS 4.3.5,
`@opennextjs/cloudflare` 1.20.20, Wrangler 4.171.1, Prisma 7.10.1
(`@prisma/client`, `@prisma/adapter-pg`), zod 4.6.7, next-intl 4.17.0
(works with Next.js 16 and OpenNext without i18n routing), Vitest 5.1.2,
Playwright 1.65.2, ESLint 9.39.5 (eslint-config-next's React plugins declare
ESLint ≤ 9), Postgres 18 (Docker `postgres:18`, 18.7 at scaffold time).
