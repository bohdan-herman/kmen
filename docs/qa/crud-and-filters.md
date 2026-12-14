# QA: CRUD and filters

Independent QA pass over the data layer of every entity and every list
(verification phase M9). Tested code: `feat/build` at `b9492a9`. Date:
2026-12-10.

Expected behaviour comes from `docs/01-brief.md` (US-xx),
`docs/02-architecture.md` (§6.2 who can do what, §8.1 pagination, §9 API
surface) and `docs/design/04-screens.md`. Every cell below is a real test
in `tests/qa/` that compares a server function's output with the exact rows
the test created, through the runtime path (`kmen_app` → `withUserTx` →
`kmen_user` + RLS).

## How to run

```sh
# a separate database in the local container; never the dev database
docker exec kmen-db-1 psql -U postgres -c "create database kmen_qa"
# .env.db with both URLs pointing at /kmen_qa, then:
npx prisma@7 migrate deploy
npm run test:qa          # vitest.qa.config.ts → tests/qa/**/*.test.ts
```

`npm run test:qa` runs on its own config against its own database. Tests
named `QA-nn: …` pinned a bug and failed until it was fixed; since the fix
pass every one of them passes with its assertions unchanged, and they stay
as regression tests for the bug they name.

Result on `b9492a9`: **9 files, 133 tests: 110 pass, 23 fail.** All 23
failures are `QA-nn` pins; every check that is not a pin passes.

Result after the fix pass (`feat/build` at `15327fc`, 2026-12-14):
**9 files, 133 tests, all pass.** Every bug below is fixed; the table at
the end of this file names the commit for each.

No Playwright journeys were added. Every finding is in the data layer, and
the counts the screens show (book footer, inbox groups, period figures)
come from server functions that are tested here directly against the rows.

## Summary

| | Cells | Checked | ✓ | ✗ | n/a | Covered elsewhere |
|---|---|---|---|---|---|---|
| A. CRUD (18 entities × C/R/U/D) | 72 | 56 | 56 | 0 | 13 | 3 |
| B. Lists (12 lists × 8 features) | 96 | 57 | 57 | 0 | 39 | 0 |
| **Total** | **168** | **113** | **113** | **0** | **52** | **3** |

After the fix pass. At `b9492a9` the ✓ / ✗ split was 44 / 12 (A), 44 / 13
(B), 88 / 25 in total.

- **n/a**: the operation or feature is not designed (for example, policies
  are ended, never deleted; periods have no search).
- **Covered elsewhere**: existing integration tests cover the cell and QA
  did not repeat it (named in the cell).

Bugs: **18** (QA-01 … QA-52; the numbers are grouped by area, so there
are gaps).
- 1 critical
- 10 major
- 7 minor

Id blocks by area:
- 01–09: book and clients
- 10–29: inbox and rules
- 30–49: ledger and deadlines
- 50–69: organisations, statements and catalog

## A. CRUD matrix

Each cell has the form *expected → test → result*. Test files are under
`tests/qa/`.

| Entity | Create | Read | Update | Delete |
|---|---|---|---|---|
| Organisations | Name 2–120 after trim; a new organisation gets a house advisor and an open period; a demo profile cannot create (§9.2, US-01, ADR 0019) → `orgs` "validates the name…", "keeps a demo account out…" → ✓ | Every membership once, by name, with the role held there (§6.2) → `orgs` "lists every organisation the user belongs to…" → ✓ | Rename → n/a: no server function, although 04 §11 lists the name field (see observation O-1) | Owner only; exact typed name; manager FORBIDDEN; forged context NOT_FOUND (§6.2, 04 §11) → `orgs` "deletes for the owner with the exact name…" → ✓ |
| Members | Accepting an advisor invitation makes a member bound to that identity (US-02) → `orgs` "an accepted advisor invitation makes an advisor…" → ✓ | Owner only; every member once; owners, then managers, then advisors; names in Czech order (04 §11.1) → `orgs` "lists every member once…" → ✓ | Role change keeps at least one owner (`LAST_OWNER`); demo locked (§6.2, T-DEMO-02) → `orgs` "changes roles while an owner remains…", "refuses membership changes in the shared demo…" → ✓ | Owner only; book and identity stay; a second removal is NOT_FOUND (04 §11.1) → `orgs` "removes a member once…" → ✓ |
| Invitations | Role, advisor identity and label; single use under concurrency (US-02, T-AUTH-05) → `orgs` "lets exactly one of two people accept…" → ✓ | Pending only, newest first; accepted, expired and revoked excluded; other tenant blind (04 §11.1) → `orgs` "lists only pending invitations…" → ✓ | Accept or expire: an expired link is refused and the preview says so (US-02) → `orgs` "refuses an expired link on accept…" → ✓ | Revoke: owner only; a second revoke is NOT_FOUND → ✓; the identity created for the invitation lingers → `orgs` "QA-50: …" → ✓ QA-50 fixed (b6ecc12) |
| Password-reset links | A second link replaces the first; manager FORBIDDEN; other tenant NOT_FOUND (ADR 0017) → `orgs` "a second link replaces the first…" → ✓ | Preview and consume are refused once the member is removed (ADR 0017) → `orgs` "a link stops working once the member is removed…" → ✓ | Consume (single use) → same test, plus the existing `password-reset.test.ts` → ✓ | Replaced on reissue → same test → ✓ |
| Statement files / imports | Same bytes give one file per organisation; advisor, foreign insurer and inactive insurer refused (§9.1) → `statements` "the same bytes resolve to one file…", "refuses advisors…" → ✓ | Library grid states equal the rows; download for managers only, audited; import status per tenant (US-10, §9.1) → `statements` grid, download and "summarises a ready import…" tests → ✓ | Upload, chunks and complete → covered elsewhere by `tests/integration/import-pipeline.test.ts` | Discard: managers of the file's organisation, once; closed month refused → ✓; open missing-payment exceptions stay in the inbox → `statements` "QA-52: …" → ✓ QA-52 fixed (cb228e8) |
| Mapping templates | Versions per insurer and name; concurrent saves never reuse a version (US-12) → `catalog` "numbers versions…", "two saves of the same template at once…" → ✓ | List per insurer with version and last use (04 §11) → `catalog` "QA-51: …" → ✓ QA-51 fixed (15327fc) | A save under the same name is a new version, newest first in the import context → `catalog` "numbers versions…" → ✓ | Delete unused only (04 §11) → `catalog` "QA-51: …" → ✓ QA-51 fixed (15327fc) |
| Normalisation rules | "Make it a rule" with the count the inbox shows; appended after existing rules; roles and tenants refused (US-23) → `rules` "creates the rule…" → ✓, but "QA-11: …" (×2) and "QA-14: …" → ✓ QA-11 fixed (d61d6a9), QA-14 fixed (d61d6a9) | By position per insurer; managers only (04 §11) → `rules` "lists rules by position…" → ✓ | Reorder renumbers 1…n; toggling keeps the place; tenants refused → `rules` "lists rules by position…", "another tenant cannot list, move or toggle…" → ✓ | n/a: rules are disabled, not deleted |
| Exceptions (decisions, bulk) | Written by the matching job → covered elsewhere by `tests/integration/matching.test.ts` | Filters, counts, search, group pages, roles (US-21) → `inbox` tests → ✓ QA-10 fixed (070a03e), QA-12 fixed (8c64811), QA-13 fixed (070a03e) (everything else ✓) | Resolve, reopen, assign, snooze, confirm and manual match report exactly what changed; stale versions come back as conflicts; more than 1,000 refused (US-22, US-24, §9.2) → `inbox` "inbox: bulk decisions report exactly what changed" block → ✓ | n/a: no delete; discarding a statement should retire them (QA-52) |
| Policies | Form create; advisor in own book only; other tenant's insurer, advisor or client refused (US-31) → `book` "creates, edits against a version…" → ✓ | Book list → see part B → ✓ QA-01 fixed (b0ff1de), QA-02 fixed (6c5e95c), QA-03 fixed (8c64811), QA-05 fixed (070a03e) | Form edit with a version conflict; bulk assign counts (duplicates once; other tenant and unknown ids not counted; more than 1,000 and inactive advisor refused) (US-30, US-31) → `book` "creates, edits…", "reports the rows actually changed…", "refuses more than 1,000 ids…" → ✓ | n/a: policies are ended, not deleted |
| Clients | Advisor in own book only; other tenant's and inactive advisors refused (US-32) → `clients` "refuses another tenant's or an inactive advisor…" → ✓ | List, search, figures → see part B → ✓ QA-04 fixed (3573d6f) | Version check; an advisor cannot hand a client to a colleague; other tenant NOT_FOUND → `clients` "creates and edits with a version check…" → ✓; moving a client breaks the old advisor's book → `clients` "QA-03: …" → ✓ QA-03 fixed (8c64811) | n/a: not designed |
| Insurers | Exactly 3 letters A–Z, day 1–28; a duplicate code in any case refused; the same code in another organisation allowed → `catalog` "validates name, code…", "refuses a duplicate code in any case…" → ✓ | Active first, then by code; the policy count includes ended policies; advisors cannot list (§6.2) → `catalog` "lists active insurers first…", "managers write; advisors cannot…" → ✓ | Managers only; other tenant and forged context NOT_FOUND → same → ✓ | n/a: deactivated, not deleted |
| Advisor splits | Other tenant's advisor, house book, duplicate month, out of range, closed month refused; advisor FORBIDDEN (ADR 0010) → `ledger` "refuses another tenant's advisor…" → ✓ | History newest first; the split in force on a day; house excluded (04 §11) → `ledger` "lists advisors with their history…" → ✓ | n/a: effective-dated, a change is a new row | n/a |
| Periods | An open period comes with the organisation → `orgs` "validates the name…" → ✓ | List newest first with counts equal to the rows; detail preview; managers only; NOT_FOUND across tenants (US-40, 04 §9.1) → `ledger` "shows counts and sums…", "lists months newest first…", "the live preview's…" → ✓ | Close: stale version → CONFLICT; open exceptions refused unless written off; advisor FORBIDDEN; other tenant NOT_FOUND (US-40, §7.4) → `ledger` "refuses advisors, other tenants, a stale version…" → ✓ | n/a |
| Payout snapshots | Written on close and equal to the preview; audited (ADR 0010) → `ledger` close test → ✓ | Advisor month detail adds up; own only; export CSV = snapshots (US-41, US-42) → `ledger` "an advisor's month detail…", "one CSV row per snapshot…" → ✓; colleague's client crashes it → `ledger` "QA-30: …" → ✓ QA-30 fixed (8c64811) | Refused (no UPDATE grant); a second close gives PERIOD_CLOSED → `ledger` "keeps the closed period immutable…" → ✓ | Refused (no DELETE grant) → same → ✓ |
| Adjustments | Validation; closed period gives PERIOD_CLOSED; advisor FORBIDDEN; other tenant's advisor or snapshot refused (§9.2) → `ledger` "validates amount, reason…", "keeps the closed period immutable…" → ✓ | Read back in list, detail and advisor totals; version bumped (04 §9.2) → `ledger` "reads back in the period's list…" → ✓ | n/a: append-only (ADR 0010) | n/a: append-only |
| Deadlines / deadline actions | Created lazily on the first act, with server-derived due date and advisor; concurrent first acts → one wins (US-50) → `deadlines` "creates the action row lazily…", "two people acting on a fresh deadline…" → ✓ | Exact items per kind and role; filters (US-50, 04 §10) → `deadlines` list tests → ✓; failures → "QA-31: …", "QA-40: …", "QA-41: …", "QA-42: …" → ✓ QA-31 fixed (8c64811), QA-40 fixed (b16282f), QA-41 fixed (93091ea + 8c64811), QA-42 fixed (93091ea) | Assign, done, snooze, note; validation; tenant refused → ✓; the assignee from a colleague's book cannot act → "QA-41: …" → ✓ QA-41 fixed (93091ea + 8c64811) | n/a: no API |
| Saved views | Private or shared; name 1–60; state validated (§9.2) → `book` "rejects an empty or over-long name…" → ✓ | Private views are the author's only; shared views reach the organisation, never another tenant; by name → `book` "private views are the author's only…", "lists the views by name…" → ✓ | Same name overwrites the author's own view; another user's same name is a separate view; the state reproduces the rows → `book` "the same name by another user…", "a saved view's filter reproduces…" → ✓ | Author only; other tenant NOT_FOUND; a second delete NOT_FOUND → same → ✓ |
| Demo sandboxes | Cap of 25 globally → covered elsewhere by `tests/integration/sandbox.test.ts` (the cap is global, so QA does not race it) | Seed progress: null without a job, null for advisors (US-04) → `orgs` "reports no seed progress…" → ✓ | n/a | Nightly expiry deletes only expired sandboxes, never a standard organisation (US-04) → `orgs` "the nightly task deletes only expired sandboxes…" → ✓ |

## B. List features matrix

Columns:
- **Filt.** — filters
- **Search** — Czech diacritics: "dvorak" finds "Dvořák", "stastna" finds "Šťastná"
- **Sort** — including ties and NULLs
- **Keyset** — no duplicates or gaps; stable when rows are inserted between pages
- **Views** — saved views
- **Bulk/counts** — bulk actions; counts shown vs the actual rows
- **Roles** — owner / manager / advisor (an advisor sees only their own book)
- **Tenant** — tenant isolation

| List | Filt. | Search | Sort | Keyset | Views | Bulk/counts | Roles | Tenant |
|---|---|---|---|---|---|---|---|---|
| Book (US-30) | ✓ insurer, advisor, product, status (active / ended / all), window 30/60/90 combine with AND; totals = rows | ✓ "dvorak", "stastna", "ŠŤASTNÁ", "zlutoucky kun", "cermak", number parts; ✓ QA-05 fixed (070a03e) (`%`, `_`) | ✓ 5 sorts × 2 directions, premium ties, NULL notice last; ✓ QA-01 fixed (b0ff1de) (`updated` ties) | ✓ unions equal the rows for every sort; insert between pages ✓; ✓ QA-01 fixed (b0ff1de), QA-02 fixed (6c5e95c) | ✓ private / shared, reproduces the rows | ✓ footer count and premium = rows; bulk assign count = rows changed | ✓ QA-03 fixed (8c64811) (otherwise advisor = own half, colleague filter empty) | ✓ org Y and forged see nothing |
| Clients (US-32) | n/a (search only) | ✓ "dvorak", "stastna", "zdarsky", typo, "nearest" never a colleague's | ✓ ties by id; ✓ QA-04 fixed (3573d6f) (not Czech order) | ✓ every client once; insert between pages ✓; foreign or forged cursor refused | n/a | ✓ policy count, active premium, nearest deadline = policies | ✓ own clients only | ✓ |
| Inbox (US-21) | ✓ insurer, kind, advisor, assignee (id / me / none), period, snoozed; combined | ✓ exact name, any case, number part; ✓ QA-10 fixed (070a03e) (diacritics), ✓ QA-13 fixed (070a03e) (`%`, `_`) | ✓ groups: rule first, then by key | ✓ "show all" pages: every row once, inserts between pages ✓ (cursor unsigned, O-3) | n/a (not designed for the inbox) | ✓ open = sum of groups = rows; bulk results = rows changed; ✓ QA-11 fixed (d61d6a9) (rule count) | ✓ own book + assigned; ✓ QA-12 fixed (8c64811) | ✓ |
| Deadlines (US-50) | ✓ kind, advisor, mine; ✓ QA-40 fixed (b16282f) (done last month back as open) | n/a | ✓ by date then key; week groups; snoozed / done last | n/a (bounded window, one response) | n/a | ✓ exact items per kind | ✓ QA-31 fixed (8c64811), QA-41 fixed (93091ea + 8c64811) | ✓ QA-42 fixed (93091ea) (throws, minor) |
| Periods (US-40) | n/a | n/a | ✓ newest first | n/a (one row per month) | n/a | ✓ lines, matched, open exceptions, amounts, statements = rows | ✓ managers only | ✓ |
| Payouts (US-41) | ✓ advisor picker for managers; an advisor's own regardless of the id passed | n/a | ✓ open months first, closed newest first | n/a | n/a | ✓ totals = lines = snapshot | ✓ QA-30 fixed (8c64811) | ✓ |
| Members (04 §11.1) | n/a | n/a | ✓ role, then Czech name order | n/a | n/a | ✓ every member once | ✓ owner only | ✓ |
| Invitations, pending | ✓ pending only | n/a | ✓ newest first | n/a | n/a | n/a | ✓ owner only | ✓ |
| Insurers (04 §11) | n/a | n/a | ✓ active first, then code | n/a | n/a | ✓ policy count incl. ended | ✓ managers; advisors read via book options | ✓ |
| Rules (04 §11) | n/a | n/a | ✓ position, renumbered | n/a | n/a | ✓ QA-14 fixed (d61d6a9) (duplicate rule); QA-11 above | ✓ | ✓ |
| Statement library (US-10) | n/a | n/a | n/a (grid) | n/a | n/a | ✓ states and file count = rows; overdue = statement day + 3 | ✓ managers only | ✓ |
| Saved views list | n/a | n/a | ✓ by name | n/a | n/a | n/a | ✓ private / shared | ✓ |

Checked feature cells: 57. ✗ cells at `b9492a9`: 13; after the fix pass: 0.
- Book: 4 (search, sort, keyset, roles)
- Clients: 1
- Inbox: 3
- Deadlines: 3
- Payouts: 1
- Rules: 1

## Bugs

Severity:
- **critical**: a whole screen fails for a role after a designed action
- **major**: wrong or missing rows, or a designed flow that cannot complete
- **minor**: an edge case or defence in depth

### QA-03 — critical — An advisor's screens crash when one of their policies belongs to another advisor's client

- **Fixed in:** `8c64811` (fix pass, 2026-12-14); the test passes unchanged.
- **Tests:**
  - `book` "QA-03: …" (×3: policy of a colleague's client, bulk reassign, policy form)
  - `clients` "QA-03: moving a client…"
- **Steps:** as a manager, do any one of:
  - put advisor B on a policy of advisor A's existing client (policy form, US-31);
  - bulk-assign advisor A's policies to advisor B (US-30);
  - move a client from A to B (client form).

  Then open the book as the advisor who now holds the policy.
- **Expected:** the advisor sees their own policies (§6.2).
- **Actual:** `listPolicies` throws `TypeError: Cannot read properties of null (reading 'displayName')`, and so does the policy detail. RLS hides the client (`clients_select` checks `advisor_id = current_advisor_id()`), but the select reads `client.displayName` as a required relation. The same root cause also breaks the inbox (QA-12), payouts (QA-30) and deadlines (QA-31).
- **Suspected code:**
  - `ROW_SELECT` / `toRowDto` in `src/features/book/server/query.ts`;
  - `getPolicyDetail` in `src/features/book/server/detail.ts`;
  - the missing rule that ties `clients.advisor_id` to the policies' advisors: `bulkAssignAdvisor`, `createPolicy` and `updateClient` in `src/features/book/server/policies.ts` and `src/features/clients/server/clients.ts`, or the `clients_select` policy.

### QA-01 — major — The book's default sort loses rows across pages when `updated_at` values tie within a millisecond

- **Fixed in:** `b0ff1de` (fix pass, 2026-12-14); the test passes unchanged.
- **Tests:** `book` "QA-01: pages after a bulk assignment…", "QA-01: pages by `updated`…"
- **Steps:**
  1. Create 150 policies.
  2. Bulk-assign all of them to one advisor (one UPDATE gives every row the same microsecond `updated_at`).
  3. Page the book with the default sort (`updated`, desc).
- **Expected:** 150 rows over two pages (§8.1 keyset).
- **Actual:** 100 rows, and the second page is empty. Rows written within the same millisecond but different microseconds are skipped too (120 → 100). The cursor stores `updatedAt.toISOString()` (millisecond precision) for a `timestamptz(6)` column, so `updated_at < cursor` and `updated_at = cursor` both miss the tied rows. The demo seed and every bulk action produce such ties.
- **Suspected code:** `keysetValue` / `typedValue` / `afterCursor` in `src/features/book/server/query.ts`. The cursor value needs full microsecond precision (for example the text of the timestamp), or the comparison needs to happen in SQL.

### QA-02 — major — The next book page fails with VALIDATION when five or more insurers (or advisors) are selected

- **Fixed in:** `6c5e95c` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `book` "QA-02: the next page loads when five or more insurers are selected"
- **Steps:**
  1. Filter the book by 5 or more insurers, with more than 100 matching rows.
  2. Load the next page.
- **Expected:** the next 30 rows.
- **Actual:** `{ ok: false, code: "VALIDATION" }`. The cursor embeds the whole filter JSON (escaped, then base64) as its scope, so it grows by about 55 characters per selected id. It goes over `MAX_CURSOR_LENGTH = 600` (and `bookPageInputSchema.cursor.max(600)`), and `verifyCursor` returns null.
- **Suspected code:**
  - `cursorScope` in `src/features/book/server/query.ts`: sign a hash of the scope instead of embedding it;
  - `MAX_CURSOR_LENGTH` in `src/server/security/cursor.ts`.

### QA-04 — minor — Clients are not listed in Czech alphabetical order

- **Fixed in:** `3573d6f` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `clients` "QA-04: …"
- **Steps:**
  1. Create clients Cibulka, Čapek, Chalupa, Zeman and Ždárský.
  2. Page the client list.
- **Expected:** Cibulka < Čapek < Chalupa < Zeman < Ždárský (Czech: Č after C, Ch after H, Ž after Z). The members list already uses this order.
- **Actual:** Čapek < Chalupa < Cibulka < Ždárský < Zeman. The keyset orders by `display_name` in the database collation (`en_US.utf8` locally), so the order also depends on the server's collation: Neon's default differs from Docker's.
- **Suspected code:** `listClients` in `src/features/clients/server/clients.ts`. Possible fixes:
  - order by `display_name COLLATE "cs-CZ-x-icu"` (and use the same collation in the keyset comparison and an index);
  - or sort by a stored Czech sort key.

### QA-05 — minor — The book search treats `%` and `_` as wildcards

- **Fixed in:** `070a03e` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `book` "QA-05: …"
- **Steps:** search the book for `%%` or `__`.
- **Expected:** no rows. The client search escapes LIKE characters (`containsPattern`).
- **Actual:** every policy of the filter (4 of 4).
- **Suspected code:** `filterWhere` in `src/features/book/server/query.ts`. `policyNumber: { contains: q, mode: "insensitive" }` passes `q` unescaped into ILIKE.

### QA-10 — major — The inbox search ignores Czech diacritics

- **Fixed in:** `070a03e` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `inbox` "QA-10: …"
- **Steps:**
  1. Create exceptions whose clients are "Dvořák Pavel" and "Šťastná Eva".
  2. Search the inbox for "dvorak", then "stastna".
- **Expected:** each search finds its row, as the book and client searches do (04 §8, "Hledání toleruje překlepy a diakritiku").
- **Actual:** 0 rows; only the exact diacritics match.
- **Suspected code:** `inboxWhere` in `src/features/matching/server/inbox.ts` (a plain `contains` on name fields, no `app.fold_czech`).

### QA-11 — major — "Make it a rule" fails with CONFLICT when the group has a snoozed row or open rows of another month

- **Fixed in:** `d61d6a9` (fix pass, 2026-12-14); the test passes unchanged.
- **Tests:** `rules` "QA-11: …" (×2)
- **Steps:**
  1. Create a rule group with 3 open rows plus 1 snoozed row (or 2 more open rows in an earlier month).
  2. Click "Make it a rule". The UI sends the count the inbox shows (`inbox-screen.tsx` → `expectedCount`).
- **Expected:** the rule is created (US-23).
- **Actual:** `{ ok: false, code: "CONFLICT" }`, every time.
- **Suspected code:** `createRuleFromGroup` in `src/features/matching/server/decisions.ts`. It counts every open row of the group in every period, snoozed rows included. The inbox counts only the period's awake rows under the active filters.

### QA-12 — major — The advisor's inbox crashes on an exception for their policy of a colleague's client

- **Fixed in:** `8c64811` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `inbox` "QA-12: …"
- **Root cause:** QA-03.
- **Actual:** `getInbox` as advisor B throws `TypeError … reading 'displayName'`.
- **Suspected code:**
  - `toRow` in `src/features/matching/server/inbox.ts`;
  - `exception-detail.ts` and `claims.ts`, which use the same select pattern.

### QA-13 — minor — The inbox search treats `%` and `_` as wildcards

- **Fixed in:** `070a03e` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `inbox` "QA-13: …"
- **Steps:** search the inbox for `%` or `_`.
- **Expected:** no rows.
- **Actual:** every row of the period.
- **Suspected code:** `inboxWhere` in `src/features/matching/server/inbox.ts`.

### QA-14 — minor — A repeated "make it a rule" adds the same rule twice

- **Fixed in:** `d61d6a9` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `rules` "QA-14: …"
- **Steps:** call `createRuleFromGroup` twice with the same group and count (a double submit or a retry) before the re-match job has run.
- **Expected:** one rule; the second call is a no-op or a CONFLICT (§10 idempotency).
- **Actual:** two identical rules, `rules_version` bumped twice and two re-match jobs.
- **Suspected code:** `createRuleFromGroup` in `src/features/matching/server/decisions.ts`.

### QA-30 — major — Advisor payouts crash when a matched line's policy belongs to a colleague's client

- **Fixed in:** `8c64811` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `ledger` "QA-30: …"
- **Root cause:** QA-03.
- **Actual:** `getPayouts` as the advisor throws `TypeError … reading 'displayName'`.
- **Suspected code:** `monthDetail` in `src/features/ledger/server/payouts.ts` (`line.policy?.client.displayName`).

### QA-31 — major — The deadlines list crashes for an advisor holding such a policy

- **Fixed in:** `8c64811` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `deadlines` "QA-31: …"
- **Root cause:** QA-03.
- **Actual:** `listDeadlines` throws, and the whole Termíny screen errors.
- **Suspected code:** `renewalItems` and `clawbackItems` in `src/features/deadlines/server/deadlines.ts`.

### QA-40 — major — A renewal marked done in a previous month comes back as open and cannot be acted on

- **Fixed in:** `b16282f` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `deadlines` "QA-40: …"
- **Steps:**
  1. Create a renewal action that is done, with `completedAt` on 25 February.
  2. Keep its send-by date (9 March) inside the window.
  3. List deadlines on 5 March.
- **Expected:** the item stays done (04 §10 "Hotové tento měsíc") or is hidden, and the version the list shows works for the next action.
- **Actual:**
  - the item is listed as `open` with `version: null`;
  - acting with that version hits the existing row, so every action returns VERSION_CONFLICT.
- **Suspected code:** `listDeadlines` in `src/features/deadlines/server/deadlines.ts`. The actions query drops done rows completed before the start of the month, but the computed item is still emitted.

### QA-41 — major — An item assigned to an advisor from a colleague's book is invisible to them and cannot be acted on

- **Fixed in:** `93091ea + 8c64811` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `deadlines` "QA-41: …"
- **Steps:**
  1. A manager assigns advisor B's renewal to advisor A's user.
  2. Advisor A opens Termíny (Moje) and clicks Hotovo.
- **Expected:** A sees the item with `canAct` and can act on it (04 §10, §6.2 "own book or assigned").
- **Actual:** the item is missing from A's list, and acting returns NOT_FOUND.
- **Existing test:** this also fails in `tests/integration/deadlines.test.ts` ("lets a manager assign a colleague's item to an advisor…").
- **Suspected code:** in `src/features/deadlines/server/deadlines.ts`:
  - `renewalItems` and `clawbackItems` read policies under RLS;
  - `resolveSubject` calls `tx.policy.findFirst` under RLS.

  Assigned items would need to come from `deadline_actions`, whose policy admits the assignee.

### QA-42 — minor — The deadlines functions throw for a context whose organisation is not visible

- **Fixed in:** `93091ea` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `deadlines` "QA-42: …"
- **Steps:** call `listDeadlines` (or `actOnDeadline` on a `payout_due` item) with a forged member context.
- **Expected:** an empty list or NOT_FOUND, as a typed result (§9).
- **Actual:**
  - `PrismaClientKnownRequestError` from `organization.findUniqueOrThrow`, so a 500;
  - this is defence in depth only: the membership check stops it first on the real request path.
- **Existing test:** this also fails in `tests/integration/deadlines.test.ts` ("shows managers everything, … nothing to a forged context").
- **Suspected code:** `listDeadlines` and the payout branch of `resolveSubject` in `src/features/deadlines/server/deadlines.ts`.

### QA-50 — minor — Revoking an advisor invitation leaves a permanent ghost advisor identity

- **Fixed in:** `b6ecc12` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `orgs` "QA-50: …"
- **Steps:**
  1. Create an invitation with `role: "advisor", newAdvisorName: "Překlep Poradce"`.
  2. Revoke it.
- **Expected:** the identity that was never used is removed, or at least not offered.
- **Actual:**
  - the identity stays active;
  - it is offered in the invitation form, the policy and client advisor pickers, the period preview, splits and payouts;
  - no code path can rename, deactivate or delete it.
- **Suspected code:** `bindAdvisor` and `revokeInvitation` in `src/features/orgs/server/invitations.ts`.

### QA-51 — minor — Settings › Šablony (list mapping templates, delete unused) is not implemented

- **Fixed in:** `15327fc` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `catalog` "QA-51: …"
- **Expected:** 04 §11, "mapping templates per insurer with version and last use", "delete only unused".
- **Actual:**
  - `src/features/imports/server/templates.ts` exports only `saveMappingTemplate`;
  - there is no list or delete function and no settings route;
  - old versions pile up.

  The roadmap does not name the section, so this may be an intended descope that is not documented.
- **Suspected code:** `src/features/imports/server/templates.ts`, `src/app/app/[orgId]/settings/`.

### QA-52 — major — Discarding a matched statement leaves its open missing-payment exceptions in the inbox and blocks the period close

- **Fixed in:** `cb228e8` (fix pass, 2026-12-14); the test passes unchanged.
- **Test:** `statements` "QA-52: …"
- **Steps:**
  1. Create a ready import with a `missing_payment` exception (`line_id` null).
  2. Discard the statement (`discardStatement`).
  3. Open the inbox for the period, kind and insurer.
- **Expected:** a discarded statement leaves nothing open behind it.
- **Actual:**
  - the exception stays `open`, and `openCount` does not drop;
  - closing (US-40) needs zero open exceptions, so the manager has to write off false claims from a mistaken file.
- **Suspected code:**
  - `discardStatement` in `src/features/statements/server/files.ts`, which retires lines and imports but not exceptions;
  - `inboxWhere` in `src/features/matching/server/inbox.ts`, which does not exclude exceptions of discarded imports.

## Observations (not filed as bugs)

- **O-1:** 04 §11 lists the organisation name on the Organisation settings page, but there is no rename function.
- **O-2:** insurer codes: 04 §11 says 3–8 characters, but the database check and the other docs say exactly 3 letters. This is a documentation inconsistency.
- **O-3:** the inbox "show all" cursor is a bare exception id, not the HMAC-signed cursor of §8.1. It is harmless, because RLS still applies.
- **O-4:** arch §9.2 lists `policyId?` on `createAdjustment`, but the input schema is strict and has no such field. This is documentation drift.
- **O-5:** two invitations can be bound to the same unlinked identity. The second accept fails with `INVITATION_INVALID`, but its preview says "valid" and it stays pending.
- **O-6:** `createInvitation` with a forged tenant context throws instead of returning a typed result.
- **O-7:** the statement library's overdue boundary uses 23:59:59 UTC, not Prague time.
- **O-8:** `SavedViewScreen` also allows `lines`, `inbox`, `deadlines` and `statements`, but only the book has saved views in the design and the code.
- **O-9:** the existing integration suite run against a fresh `kmen_qa` at `b9492a9`:
  - 5 failed tests, 696 passed, 20 skipped;
  - 3 more files fail to load: `auth`, `matching` and `request-context` (a `JOBS` env configuration error and module mocking).

  Two of the failing tests are QA-41 and QA-42. The others (in `ai-suggest`, `maintenance` and the `ai_usage` isolation file) were not investigated in this stream.

## Fix pass (2026-12-14)

All 18 bugs are fixed on `feat/build`; no QA test was edited to pass.

| Bug | Severity | Commit | Fix |
|---|---|---|---|
| QA-03 | critical | `8c64811` | ADR 0021: an advisor reads the client of any policy they can read and the policy of a deadline assigned to them; writes stay own-book only |
| QA-12, QA-30, QA-31 | major | `8c64811` | Root cause QA-03 |
| QA-01 | major | `b0ff1de` | Default sort pages exactly when `updated_at` values tie |
| QA-02 | major | `6c5e95c` | The cursor carries a fixed-length digest of the scope instead of the scope |
| QA-10 | major | `070a03e` | Inbox search compares folded columns (`client_name_search`) with `app.fold_czech(query)` |
| QA-11 | major | `d61d6a9` | "Make it a rule" counts the group with the inbox's own filters and period |
| QA-40 | major | `b16282f` | An item done in an earlier month stays off the list |
| QA-41 | major | `93091ea`, `8c64811` | Assignees act on the item; reads follow the QA-03 rule, so the resolver fallback is gone (`b16282f`) |
| QA-52 | major | `cb228e8` | Discarding a statement deletes the exceptions of its imports |
| QA-04 | minor | `3573d6f` | `clients.display_name` uses the ICU `cs-CZ` collation |
| QA-05, QA-13 | minor | `070a03e` | `%`, `_` and `\` are escaped in every LIKE search (`likeLiteral`) |
| QA-14 | minor | `d61d6a9` | A rule group whose rules all exist answers CONFLICT |
| QA-42 | minor | `93091ea` | A forged context gets an empty result |
| QA-50 | minor | `b6ecc12` | Revoking an invitation deactivates an advisor identity nothing refers to |
| QA-51 | minor | `15327fc` | Settings › Šablony: list per insurer with last use; delete only unused versions (RLS repeats the rule) |

