# Kmen — product brief

> Stage: ARCHITECT · approved 2026-12-08 · Name **Kmen** (Czech broker slang for
> "book of business"), decided 2026-12-08. Name check: no software product called
> Kmen was found; `kmen.cz` is an unrelated encyclopedia site; trademark
> databases could not be queried automatically.

## 1. Problem

An independent Czech insurance brokerage works with 8–15 insurers. Every month
each insurer sends a commission statement in its own layout — XLSX or CSV,
Windows-1250 or UTF-8, merged headers, Czech number formats, policy numbers
with or without prefixes, clawbacks (storno) as negative lines or as a flag
column. The office manager reconciles them by hand in Excel for two to three
days, pays advisors their share, and finds missing or wrong commissions months
later, when they are hard to claim. In parallel, nobody owns the calendar of
**renewal windows**: under § 2807 of the Civil Code a client's notice must reach
the insurer at least six weeks before the end of the insurance period, or the
policy runs another year — the moment a broker can win or lose a client.

Kmen turns the monthly reconciliation into an inbox of exceptions, makes advisor
payouts reproducible, and shows every deadline that matters before it passes.

## 2. Personas

**Petra Dvořáková, 41 — office manager and co-owner** (primary). Javor &
Partneři s.r.o., Olomouc: four advisors, ~2,600 clients, ~7,000 policies with 11
insurers. Desktop, two monitors, keyboard-heavy, Excel expert. Wants: close the
month in an afternoon; never pay an advisor the wrong amount; a claim list for
each insurer.

> *Thursday 16:00, the 8th.* Payouts are due tomorrow. Nine of eleven statements
> are in; one insurer switched to an export with `LP-` in front of every policy
> number; 312 lines do not match because of leading zeros. Petra pays advisors on
> last month's average and writes "fix next month" on a sticky note.

**Tomáš Krejčí, 34 — advisor** (secondary). ~1,800 policies. Mostly on the phone
between client visits. Wants: see his own commissions and clawbacks, and which of
his clients' renewal windows close soon. Must **not** see colleagues' books or
commissions.

**The owner** (tertiary): invites people, sets commission agreements and splits,
deletes the organisation.

## 3. Jobs to be done

1. *When statements arrive,* I want them read and matched to my book in minutes,
   *so I can spend my time only on what does not fit.*
2. *When something does not fit,* I want to know why in one sentence and fix a
   whole group at once, *so the same problem never comes back next month.*
3. *When I close the month,* I want payouts that never change afterwards, *so
   advisors trust them.*
4. *When an insurer underpays,* I want a list I can send them, *so I get the money.*
5. *Every week,* I want to see which renewal windows and statements are due, *so
   no deadline passes unnoticed.*
6. *As an advisor,* I want my own numbers on my phone, *without seeing anyone
   else's.*

## 4. User stories and acceptance criteria

IDs are referenced by the roadmap and the tests. "Manager" = owner or manager role.

### Access and tenancy

- **US-01 Sign up and create a brokerage.** Given a visitor on `/sign-up`, when
  they submit a valid email, a password of ≥ 12 characters and pass Turnstile,
  then an account and an empty organisation are created, they are its owner, and
  the overview shows a designed empty state with "Load sample brokerage" and
  "Add your first insurer". Invalid input shows field errors without losing typed
  values; a duplicate email shows a neutral message.
- **US-02 Invite a colleague.** A manager creates an invitation link with a role
  (manager or advisor) and, for advisors, the advisor identity; the link is
  single-use and expires in 7 days. An advisor who accepts it sees only clients,
  policies, lines, exceptions, deadlines and payouts of their own book — verified
  by the tenant-isolation suite through the UI, the API and direct SQL.
- **US-03 Demo account.** The sign-in page offers the demo account (manager) and
  a demo advisor account; their data resets nightly; password change and
  organisation deletion are disabled for them.
- **US-04 Sandbox.** A signed-in user can load a sample brokerage into a new
  sandbox organisation (≤ 25 at once globally, deleted after 7 days); the job
  shows progress and the overview is ready in ≤ 60 s.

### Statements

- **US-10 Statement library.** A grid of insurers × months shows each statement
  as received, waiting (sample), missing or overdue (past the insurer's statement
  day + 3 days). A manager can download the original file; advisors cannot see
  this screen.
- **US-11 Import statements.** A manager drops one or more files. For each file
  the app detects the insurer and template (by name hint, header fingerprint and
  the saved templates), parses it in the background and shows a preview of the
  first 50 rows with row-level errors before anything is uploaded. On "Import",
  rows upload in chunks with a progress bar; if the connection drops, the import
  resumes from the last confirmed chunk. Importing the same file twice resolves to
  the existing import. **Acceptance:** the 11 sample files (~5,700 rows) parse in
  ≤ 1 s and are matched in ≤ 15 s on the demo; the UI never freezes (no long task
  > 50 ms).
- **US-12 Map an unseen layout.** For a file with no template, the mapper shows
  the sheet, lets the manager pick the header row(s), assign columns to fields
  (policy number, amount, kind, date, client, premium base, vehicle), and choose
  number/date/sign formats; the preview re-validates on every change; the mapping
  is saved as a template for that insurer. Required fields and type errors are
  explained next to the field.
- **US-13 Suggest a mapping (M8).** "Suggest mapping" pre-fills the
  mapper using Claude from masked samples; nothing is saved until the manager
  confirms; disabled gracefully when the budget is used up.

### Matching and the exceptions inbox

- **US-20 Automatic matching.** After an import completes, matching runs in the
  background; the import shows matched %, totals, and exceptions by kind. Every
  matched line can explain itself ("Matched on normalised policy number 12345
  after rule *strip prefix LP-*; expected 412.00 Kč at 12 %, received 412.00 Kč").
- **US-21 Exceptions inbox.** Open exceptions are grouped by kind and cause
  (e.g. "Lipová — policy number format changed — 140"), filterable by insurer,
  kind, advisor, assignee and period; a split view shows the explanation, the
  source row and the candidate policy. Keyboard: `j/k` move, `x` select, `e`
  resolve, `a` assign, `s` snooze, `/` search, `?` help. Inbox zero has a designed
  empty state.
- **US-22 Bulk resolve.** Selecting up to 1,000 exceptions and choosing a
  resolution (matched, accepted difference, claim raised, written off, not an
  issue) updates them **optimistically**; counters animate; on a version conflict
  or error the affected rows roll back with a toast that says which ones and why.
- **US-23 Make it a rule.** For a group with a suggested normalisation rule, the
  manager previews how many lines would match, accepts, and the group disappears
  after re-matching; the next import from that insurer matches those lines
  automatically.
- **US-24 Confirm suggested matches.** Fuzzy suggestions show name similarity and
  premium difference; confirming in bulk matches them (`fuzzy_confirmed`).
- **US-25 Claim list.** Missing payments and underpaid lines for one insurer and
  period export as a CSV claim list (safe against spreadsheet formula injection);
  the export is audited.

### Book of business

- **US-30 Book table.** 7,000 policies in a virtualised table with server-side
  sort and filter (insurer, advisor, product, status, renewal window, text
  search), keyset pagination, column chooser, saved views (private or shared),
  and row selection with bulk "assign advisor" (managers). Filter changes respond
  in ≤ 300 ms p95 on the demo data.
- **US-31 Create and edit policies.** A policy form validates: policy number
  (non-empty, insurer hint), start ≤ period start < period end, fixed-term end
  after start, premium > 0 with Czech number input, payment frequency, product
  line, client and advisor from the same organisation. Inline edit of premium and
  advisor is optimistic with a version check; a conflict shows the other change.
  Notice deadline and send-by date are recomputed on save.
- **US-32 Clients.** A client list and detail with their policies; client search
  is typo-tolerant (trigram).
- **US-33 Book import from CSV (first to cut if late).** Clients and policies import
  through the same parser with a mapping and a row-level error report.

### Ledger

- **US-40 Close a period.** A manager sees the period summary (lines, matched %,
  open exceptions, per-advisor preview); closing requires zero open exceptions or
  an explicit write-off; the close writes immutable payout snapshots; any later
  correction is an adjustment in an open period that references the snapshot.
- **US-41 Advisor payouts.** An advisor sees their own payout history and the
  lines behind each total, on desktop and phone.
- **US-42 Payout export.** CSV per period, audited.

### Deadlines

- **US-50 Deadlines.** One list, grouped by week: renewal windows (notice
  deadline and send-by), statements overdue, clawbacks expected (ended policies
  whose storno has not appeared yet), payout day. Filters: mine, advisor, kind.
  Actions: assign, mark done, snooze to a date, add note. Advisors see their own
  book's items. Works on a phone (single column, swipe-free buttons ≥ 44 px).
- **US-51 Show the rule.** Every computed date shows the legal rule it comes
  from (e.g. "§ 2807 OZ — notice must arrive six weeks before the period ends")
  with the source link and "not legal advice".

### Cross-cutting

- **US-90 Accessibility:** WCAG 2.2 AA; full keyboard use of inbox and tables;
  screen-reader announcements for bulk actions and import progress.
- **US-91 Languages:** Czech (default) and English UI; Czech formats for money
  and dates.
- **US-92 Every screen** has designed loading (skeletons matching the layout),
  empty, error and partial states.

## 5. MVP scope

In: US-01…04, US-10…13, US-20…25, US-30…33, US-40…42, US-50…51, US-90…92.
Cut order if time runs out: **US-33** (book CSV import) first, then **US-13**
(AI mapping suggestion, M8 — the last feature milestone before hardening).
Decided 2026-12-08: no e-mails in the MVP (one-time links); demo = shared
account reset nightly + up to 25 personal sandboxes for 7 days.

## 6. Non-goals (explicit)

- Not a broker CRM: no client communication, no sales pipeline, no tasks beyond
  deadlines.
- No policy administration with insurers, no API integrations with insurers, no
  PDF statements (that is AI-document territory).
- No accounting, invoicing or tax; no payroll — payouts are exported.
- No e-mail sending in the MVP (password reset, verification and invitation
  e-mails come later with a provider); no statements by e-mail.
- No legal advice: dates are computed from cited rules and labelled as such.
- No real personal data in the demo; no birth numbers (rodné číslo) ever.
- No native mobile app; responsive web only.

## 7. Success metrics

Product (what a real brokerage would measure):
- Month-end reconciliation time: from 2–3 days to **under 2 hours**.
- Auto-match rate ≥ **95 %** from the second month (rules learned).
- Missing commission found and claimed per month (CZK) — visible on the overview.
- Payout corrections after close: **0** edits (only adjustments).
- Renewal windows missed: **0** without a recorded decision.

Engineering quality (measured and published in the README):
- Lighthouse ≥ 90 performance and 100 accessibility on landing, inbox and book
  (desktop); CWV budgets in the architecture.
- k6: 50 RPS for 10 minutes within the p95 targets; error rate < 0.5 %.
- Parse benchmark: 50k rows ≤ 3 s in CI.
- Tenant-isolation suite: every table × operation × role, green.

## 8. Two-minute demo script

| Time | Action | What the viewer sees |
|---|---|---|
| 0:00 | Open the live demo, sign in as the demo manager | Overview: "November — 11 statements waiting, 3 renewal windows close this week" |
| 0:10 | Statements → select all 11 waiting → Import | Per-file progress; "5,712 rows parsed in 0.6 s" (in a background worker; the page stays responsive) |
| 0:25 | Matching finishes | "96.9 % matched · 247 exceptions in 7 groups" |
| 0:35 | Inbox → group "Lipová — policy number format changed (140)" | Explanation and the suggestion "strip prefix `LP-` → 140 lines would match" |
| 0:45 | "Make it a rule" | The group collapses, the counter runs 247 → 107; matched rises to 99.4 % |
| 0:55 | "Missing payments — 37 · 41,200 Kč" → select the group → Add to claim list → Export | The group leaves the inbox (107 → 70); a CSV claim list per insurer downloads |
| 1:10 | Keyboard triage: move with `j`, resolve two amount mismatches as "claim raised" | Optimistic updates (70 → 68); undo toast |
| 1:20 | Book → saved view "Renewal window ≤ 30 days" → advisor Tomáš | 23 policies; one opened: notice deadline 14 Jan, send by 7 Jan, "§ 2807 OZ" source |
| 1:35 | Phone frame, signed in as Tomáš | Only his deadlines and his payouts; the same URL of a colleague's policy returns "not found" |
| 1:50 | Back as manager: Close period → preview | Per-advisor payouts; "Close" writes an immutable snapshot |
| 2:00 | End | |
