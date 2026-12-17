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


## Re-run (2026-12-15)

An independent re-run after the fix pass. Tested code: `feat/build` at
`c0e0d0d`, against a separate database `kmen_qa` (all migrations up to
`20261214200000_mapping_template_delete` applied). The existing tests were
not changed; the new cells are new files in `tests/qa/`.

```sh
# point both URLs at kmen_qa for this shell only (dotenv does not override them)
export DATABASE_URL_OWNER=postgres://postgres:…@localhost:57432/kmen_qa
export DATABASE_URL_APP=postgres://kmen_app:…@localhost:57432/kmen_qa
npx prisma@7 migrate deploy
npm run test:qa
```

### Counts

- **The suite as it stood (9 files, 133 tests): all pass.** Every one of
  the 23 `QA-nn` pins from the first pass still holds.
- **With the re-run's files (16 files, 188 tests): 182 pass, 6 fail.**
  All 6 failures are new `QA-nn` pins; every check that is not a pin
  passes. Two full runs gave the same result.

| File | Tests | Pass | Pins (fail) |
|---|---|---|---|
| `cross-book.test.ts` | 13 | 10 | 3 (QA-06 ×2, QA-43) |
| `quotas.test.ts` | 12 | 12 | 0 |
| `czech-order.test.ts` | 4 | 4 | 0 |
| `templates.test.ts` | 5 | 5 | 0 |
| `discard.test.ts` | 3 | 2 | 1 (QA-53) |
| `overview.test.ts` | 7 | 6 | 1 (QA-15) |
| `fix-neighbours.test.ts` | 11 | 10 | 1 (QA-54) |
| **New** | **55** | **49** | **6** |

### New cells

| | Cells | ✓ | ✗ |
|---|---|---|---|
| C. Fixes checked beyond their own test | 11 | 10 | 1 |
| D1. Tenant quotas | 12 | 12 | 0 |
| D2. Cross-book visibility (ADR 0021) | 11 | 9 | 2 |
| D3. Czech order of the client list | 4 | 4 | 0 |
| D4. Mapping templates | 5 | 5 | 0 |
| D5. Discarding a statement | 3 | 2 | 1 |
| D6. Overview: *Termíny tento týden* | 4 | 4 | 0 |
| D7. Overview: *Chybějící provize* = inbox *chybí* | 3 | 2 | 1 |
| **Total** | **53** | **48** | **5** |

The 113 cells of parts A and B are unchanged (113 ✓ / 0 ✗): their tests
all pass at `c0e0d0d`. With the re-run: **166 checked cells, 161 ✓, 5 ✗.**

New bugs: **5** (QA-06, QA-15, QA-43, QA-53, QA-54), 6 failing tests.
- 0 critical
- 1 major
- 4 minor

#### C. Fixes checked beyond their own test (`fix-neighbours`, and the D files)

| Fix | Neighbouring check | Result |
|---|---|---|
| QA-01 | After one bulk assignment (one microsecond for 150 rows), every sort × both directions pages 150 rows once; the advisor who now holds them pages the same 150 | ✓ |
| QA-02 | 20 insurers + 3 advisors + a search page through 140 rows; the short cursor is still bound to its filter: another insurer set, sort, search or tenant → VALIDATION | ✓ |
| QA-05, QA-13 | `%`, `_` and `\` are literal in the book (≥ 2 characters), client and inbox searches; "100%" finds "100% Servis" and not "1000 Servis" | ✓ |
| QA-10 | The inbox finds a missing payment by its *policy's* client name (no line): "reznickova", "ŘEZNÍČKOVÁ", "zofie"; the advisor of the book finds it, a colleague does not | ✓ |
| QA-12 | The exception detail of B's policy of A's client opens for B with the client's name; NOT_FOUND for A and for org Y | ✓ |
| QA-31, QA-41 | Clawback kind: B's ended policy of A's client is B's item; assigned to A, A sees it with `canAct` and closes it | ✓ |
| QA-40 | Statement and clawback kinds done in an earlier month stay off the list | ✓ |
| QA-42 | Manager and advisor overview for a forged context: empty blocks, no exception | ✓ |
| QA-50 | Revoking an advisor invitation bound to an identity that holds a book keeps it active | ✓ |
| QA-50 | … bound to an identity with payout history (splits, paid lines) but no book → deactivated | ✗ QA-54 |
| QA-50 | Revoking a manager invitation touches no identity; a second revoke is NOT_FOUND | ✓ |
| QA-03, QA-41 | → D2 | |
| QA-04 | → D3 | |
| QA-51 | → D4 | |
| QA-52 | → D5 | |

Not re-checked beyond their own tests: QA-11, QA-14 (rule creation) and
QA-30 (payouts); their pins pass.

#### D1. Tenant quotas (`quotas`)

The standard tier (5,000 files, 2 GiB, 500,000 lines) and the basic
per-user rules are covered by `tests/integration/quotas.test.ts` and
`sandbox.test.ts`; the QA cells test the other tiers at their exact
boundaries through the data layer.

| Cell | Expected → result |
|---|---|
| Sandbox files | 100th live file accepted, 101st `QUOTA_EXCEEDED`, live count stays 100; the same bytes again answer with the existing file and spend nothing; a discard frees exactly one slot → ✓ |
| Sandbox revive | Bringing back a discarded file (same bytes) at the limit → `QUOTA_EXCEEDED` as a typed answer; the file stays discarded → ✓ |
| Demo files | 200th accepted, 201st refused → ✓ |
| Independence | A sandbox at its limit blocks neither another sandbox nor org X → ✓ |
| Sandbox bytes | 15 MiB + 10 MiB (= 25 MiB) accepted, 10 MiB + 1 B and then 1 B more refused; a discarded file's bytes do not count → ✓ |
| Demo bytes | 50 MiB exactly accepted, 1 B more refused → ✓ |
| Sandbox lines | 20,000 live + 5,000 = 25,000 accepted, 5,001 and then 1 more refused; failed imports never count; discarding a statement through the library gives its 10,000 lines back → ✓ |
| Demo lines | 90,000 accepted, 90,001 refused → ✓ |
| Organisations per user | Only standard organisations the user created count: a sandbox and a membership elsewhere do not; the 6th answers `QUOTA_EXCEEDED` → ✓ |
| … concurrent | Three requests at once at four organisations: exactly one created, two `QUOTA_EXCEEDED`, five in total → ✓ |
| One sandbox per user | `SANDBOX_EXISTS` for the same user only; another user gets theirs; a standard organisation is still allowed; one seed job per sandbox, none for the refusal → ✓ |
| … concurrent | Two requests at once: one sandbox, one `SANDBOX_EXISTS` → ✓ |

#### D2. Cross-book visibility, ADR 0021 (`cross-book`)

| Cell | Expected → result |
|---|---|
| Client of a held policy | Advisor B reads A's client (name, contact) through B's policy; the detail lists only B's policy and B's figures (1 policy, 250,000) → ✓ |
| Managers | Owner and manager see both policies and the full figures (2, 350,000) → ✓ |
| Lists stay one's own book | Not in B's client list, client search or policy-form picker; B's book search by the client's name finds B's policy with the client's name → ✓ |
| Client write refused | B cannot edit the client (kept advisor → `advisor_own`; taking it over → refused); the row is unchanged → ✓ |
| Refusal answer | Taking over answers `VERSION_CONFLICT` although the version is current → ✗ QA-06 |
| Own policy of that client | B saves their policy and the client stays; a new policy for that client is refused (`client_required`) → ✓ |
| End of visibility | Once the policy moves back to A, B gets NOT_FOUND for the client → ✓ |
| Tenants | Org Y and a forged context: NOT_FOUND for the client and both policies → ✓ |
| Assigned deadline | The assignee reads the policy and its client and acts on the item; it is in neither their book nor their client list; the form edit is refused and the inline premium edit changes nothing (the inline *answer*: ✗ QA-06) → ✓ |
| End of assignment | B keeps the policy; reassigning the item to the manager ends A's read; an advisor cannot assign a colleague's item to themselves (FORBIDDEN) → ✓ |
| In SQL | An advisor inserts a deadline action on a colleague's policy, assigned to themselves, and can then read that policy and its client → ✗ QA-43 |

#### D3. Czech order of the client list (`czech-order`)

| Cell | Expected → result |
|---|---|
| Letters | Adamec < Adámek < Cibulka < Čapek < Ďuriš < Dvorak < Dvořák < Hrubý < Chalupa < Ivanov < Rybář < Řezník < Sýkora < Šimek < Tichý < Ťoupal < Úlehla < Zeman < Žák, inserted in reverse; equal to `Intl.Collator("cs")` (the members list's order) → ✓ |
| Companies, case, ties | "ČEZ…", "Čáp…", "chata…", "Chata…", "CH-Servis", "novák"/"Novák" ×2, "Šťastná"/"Stastna", "Žluťoučký"/"Zlatý": `Intl.Collator("cs")` order, equal names by id → ✓ |
| Keyset | 330 clients over 4 pages around č/ch and many equal names: Czech order, none lost or repeated; a row inserted between pages is listed once → ✓ |
| Advisor | An advisor's own list follows the same order → ✓ |

NULLs: n/a (`display_name` is NOT NULL).

#### D4. Mapping templates (`templates`)

| Cell | Expected → result |
|---|---|
| List | Active insurers first, then by code; per name newest version first; import count and last use (the latest import); insurers without templates left out; an inactive insurer's templates listed last → ✓ |
| List roles | Owner and manager list; advisor NOT_FOUND; org Y and a forged context never see X's templates → ✓ |
| Delete unused | Deleted once (a second delete NOT_FOUND); gone from the list and the mapper; audited; the next save continues after the highest remaining version → ✓ |
| Refuse used | CONFLICT while an import refers to it, also after that import was discarded; the import keeps its mapping; in SQL the manager deletes 0 rows → ✓ |
| Delete roles | Advisor, org Y (either organisation id), forged → NOT_FOUND; malformed id → VALIDATION; in SQL advisor and org Y delete 0 rows → ✓ |

#### D5. Discarding a statement (`discard`, real matching)

| Cell | Expected → result |
|---|---|
| Its exceptions | Matching raised an amount mismatch, an unknown policy and two missing payments; after the discard none is left, the inbox's open count equals the other insurer's exceptions, *chybí* is 0, the overview's period figures follow, and the other statement's exceptions are unchanged (ids, status, versions) → ✓ |
| Roles | The advisor's inbox loses the exception too; the advisor cannot discard (NOT_FOUND) → ✓ |
| What others concluded from it | Two copies of one statement: the second copy's lines were flagged as duplicates of the first; after discarding the first, they stay ignored as duplicates of lines that no longer exist → ✗ QA-53 |

#### D6. Overview: *Termíny tento týden* (`overview`)

Seven renewals at −2, 0, +1, +4, +5, +6 and +12 days; one done, one
snoozed past today, one with a snooze that ended. The figure, the five rows,
the counts by kind and the overdue count are compared with the deadlines
list's own items (open or snooze ended, due from today to Sunday).

| Cell | Result |
|---|---|
| Manager on a Wednesday | ✓ |
| Manager on a Monday (the whole week) | ✓ |
| Manager on a Sunday (only Sunday) | ✓ |
| Advisor: own and assigned items only; a colleague's never; *Nejbližší termín* is a renewal they can act on | ✓ |

#### D7. Overview: *Chybějící provize* = inbox *chybí* (`overview`)

| Cell | Expected → result |
|---|---|
| Same month, same rows | Open and awake missing payments only (assigned, without an amount, a snooze that ended today); not snoozed, resolved or another month's; equal to `getInbox(…).missingMinor` (1,280.50 Kč); *Krátce zaplaceno* from the open mismatch → ✓ |
| Before lines, after a decision | Null while the month has no lines; drops with a decision and stays equal to the inbox → ✓ |
| Prague midnight | At 00:30 in Prague a snooze that ends that day: overview 150 Kč, inbox 100 Kč → ✗ QA-15 |

### New bugs

#### QA-53 — major — Discarding the first of two copies of a statement leaves the second copy's lines as duplicates of nothing

- **Test:** `discard` "QA-53: …"
- **Steps:**
  1. Upload the same insurer's statement for a month twice (for example its CSV and its XLSX export: different bytes, the same lines). Matching flags every line of the second import `ignored` (step `duplicate`) and opens a `duplicate_line` exception for each.
  2. Discard the *first* file (statement library).
- **Expected:** the lines of the second copy are now the month's only lines: they pay their policies (or, failing that, the policies show as missing payments), and no exception points at a discarded statement.
- **Actual:**
  - the second copy's lines stay `ignored` with `duplicateOfImportId` = the discarded import (2 of 2);
  - their 2 `duplicate_line` exceptions stay open;
  - the policies are neither paid nor missing, so the month's commission disappears from payouts without any sign — *Chybějící provize* does not show it, and the inbox's primary decision for a duplicate (*Není problém*) does not re-match the line.
- **Suspected code:** `discardStatement` in `src/features/statements/server/files.ts` (it removes the discarded imports' own lines and exceptions only); `flagDuplicates` in `src/features/matching/server/match-import.ts`. The imports whose lines name a discarded import in `duplicateOfImportId` need a re-match (for example a `match_import` job per affected import).

#### QA-06 — minor — A refused write on a colleague's client or policy answers VERSION_CONFLICT

- **Tests:** `cross-book` "QA-06: B's refused edit …", "QA-06: the assignee's refused inline premium edit …"
- **Steps:**
  1. Advisor B holds a policy of advisor A's client (ADR 0021) and opens the client; or advisor A has a deadline of B's policy assigned and calls the inline premium edit.
  2. Save with the current version.
- **Expected:** a refusal that says the caller may not edit (FORBIDDEN or NOT_FOUND); nothing changes.
- **Actual:** nothing changes (✓), but the answer is `VERSION_CONFLICT` (the inline edit also returns the unchanged row as "current"). The UI tells the user someone else changed the record and to reload; reloading shows the same version, so the user loops. The client case is reachable from the UI: `ClientDetail` shows *Upravit* to every viewer.
- **Suspected code:** `updateClient` in `src/features/clients/server/clients.ts` and `editPolicyInline` / `conflictFor` in `src/features/book/server/policies.ts`: since ADR 0021 a readable row can still be unwritable, so `count === 0` no longer means a stale version. The client detail could also hide *Upravit* for a client outside the advisor's book.

#### QA-15 — minor — Between midnight in Prague and midnight UTC the overview and the inbox disagree on snoozes

- **Test:** `overview` "QA-15: …"
- **Steps:**
  1. A missing payment snoozed until 16 December, another one not snoozed.
  2. Open the overview and the inbox at 00:30 on 16 December in Prague (23:30 UTC on the 15th).
- **Expected:** both show 150 Kč (*Chybějící provize* = *chybí*); "today" is the day in Prague (`src/shared/calendar-day.ts`).
- **Actual:** the overview shows 150 Kč (`todayInPrague()`), the inbox 100 Kč: `inboxWhere` takes today from `new Date().toISOString()` (UTC). The same UTC day is used by the inbox page (`today` prop) and by `snoozeExceptions`' range check. The window is 1 hour in winter and 2 hours in summer, every night.
- **Suspected code:** `inboxWhere` in `src/features/matching/server/inbox.ts`, `src/app/app/[orgId]/exceptions/page.tsx`, `snoozeExceptions` in `src/features/matching/server/decisions.ts`.

#### QA-43 — minor — In SQL an advisor can give themselves read access to a colleague's policy and client

- **Test:** `cross-book` "QA-43: …"
- **Steps:** as advisor A under `kmen_user` with A's context, insert a `deadline_actions` row with `policy_id` = a policy of advisor B, `advisor_id` = A's identity and `assignee_id` = A.
- **Expected:** refused, or it grants nothing: writes stay own-book only (ADR 0021), and the isolation suite tests the policies in SQL without the application.
- **Actual:** the insert passes `deadline_actions_insert` (it checks only `advisor_id`, not that the policy belongs to that advisor; the same-org trigger checks only the organisation), and A can then read B's policy and, through it, B's client.
- **Defence in depth only:** the application derives the advisor from the policy under RLS (`resolveSubject`), so the real request path answers NOT_FOUND. The policy id has to be known (an exception of B's book assigned to A carries it).
- **Suspected code:** the `deadline_actions_insert` policy (migration `domain_tables`) or a BEFORE INSERT trigger that requires `advisor_id` to be the policy's advisor for non-managers (the SEC-08 trigger covers UPDATE only).

#### QA-54 — minor — Revoking an invitation deactivates a departed advisor's identity that still has commission history

- **Test:** `fix-neighbours` "QA-54: …"
- **Steps:**
  1. An identity without a login and without a book, but with an advisor split and paid statement lines (an advisor who left; the book was handed over). It is offered among the unlinked advisors of the members page.
  2. Create an advisor invitation bound to it, then revoke the invitation.
- **Expected:** the identity stays active and offered: it has been used.
- **Actual:** it is deactivated. It disappears from the unlinked advisors (it can no longer be invited again or linked), from the period's adjustment picker and from the active pickers; nothing can reactivate it.
- **Suspected code:** `retireUnusedAdvisor` in `src/features/orgs/server/invitations.ts` (the QA-50 fix). It checks memberships, clients, policies and invitations, but not splits, statement lines, exceptions, payout snapshots, adjustments or deadline actions. It could also retire only an identity the revoked invitation itself created.

### Observations (re-run)

- **O-10:** advisor pickers and filters (book, inbox, deadlines, client form, splits, payouts) order `advisors.display_name` in the database's default collation, so Čermák sorts before Cibulka locally and after Zeman on a `C` collation. Only clients and members have a specified Czech order; the pickers have none in the design, so this is not filed as a bug.
- **O-11:** deleting the newest unused template version lets the next save take its number again (v2 deleted → the next save is v2). Nothing referred to the deleted version, but the audit log then has two different `template.save`/`template.delete` events for "version 2".
- **O-12:** `getInbox(…).missingMinor` is `-0` when nothing is missing. The toolbar compares it with `=== 0` and hides it, so nothing shows; any other consumer that formats it would print "−0,00 Kč".
- **O-13:** the quotas count files in the `uploading` state. An upload abandoned before its bytes arrive keeps a slot (100 in a sandbox) until the file is discarded; the library lists such files (status `uploading`), and a manager can discard them there.

## Fix pass after the re-run (2026-12-15)

All five new bugs are fixed on `feat/build`; no QA test was edited. The QA
suite on `kmen_qa` (after `migrate deploy` and
`scripts/db/local-storage-plan.sql`): **16 files, 188 tests, all pass**.

| Bug | Severity | Commit | Fix |
|---|---|---|---|
| QA-53 | major | `dc44d20` | Discarding a statement re-matches the open-month imports whose lines were ignored as duplicates of a discarded import, oldest first, in the same transaction |
| QA-06 | minor | `3ae38a8` | `updateClient` and the inline policy edit answer `FORBIDDEN` for an advisor on a readable colleague's row; the client detail and the policy page hide *Upravit* when the viewer cannot edit |
| QA-15 | minor | `57a4128` | The inbox filter, the inbox page's `today` and the snooze range check use `todayInPrague()` |
| QA-43 | minor | `ad3f0e5` | `deadline_actions_insert`: an advisor inserts only for a policy in their own book and without an assignee (with SEC-22) |
| QA-54 | minor | `b073893` | An identity is retired only when nothing refers to it: no login, invitation, client, policy, split, statement line, exception, payout snapshot, adjustment or deadline action |

O-10 … O-13 stay observations (not filed).
