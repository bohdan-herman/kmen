# ADR 0010 — Money and the period ledger: integer haléře, immutable close, adjusting entries

- Status: accepted
- Date: 2026-12-08

## Context

Kmen computes advisor payouts. Payouts that change after they were paid destroy
trust; floating-point money destroys it faster.

## Decision

- **Money is `bigint` minor units (haléře)** in every column named `*_minor`;
  currency is CZK only in the MVP (`currency char(3) default 'CZK'` on the few
  tables where it may vary later). Rates are `int` **basis points**
  (`1250` = 12.50 %). Prisma maps `BigInt` to JS `bigint`; the data layer
  converts to `number` at the DTO boundary after asserting
  `Number.isSafeInteger`. Formatting only through `Intl.NumberFormat('cs-CZ', {
  style: 'currency', currency: 'CZK' })`.
- **Rounding:** one function, half-away-from-zero to whole haléře, used in TS and
  mirrored in SQL; property tests prove both agree.
- **Periods:** one row per organisation and month (`periods`, `open | closed`).
  Statement lines, exceptions and adjustments belong to a period.
- **Close:** `closePeriod(periodId, expectedVersion)` — manager/owner only; fails
  if open exceptions remain unless the user explicitly writes them off; in one
  transaction it locks the period row, computes per-advisor totals (gross
  commission, clawbacks, adjustments, advisor share by split), inserts
  `payout_snapshots` and sets `closed`. A trigger rejects any insert, update or
  delete of lines, exceptions or adjustments that belong to a closed period.
  `payout_snapshots` has no `UPDATE`/`DELETE` grant at all.
- **Corrections after close** are `adjustments` in the next open period that
  reference the original snapshot — never edits of history.
- **Advisor split:** `advisors.split_bp` with `advisor_splits` history
  (effective-dated) so a split change does not rewrite past periods.
- **Exports:** payout CSV and claim list CSV are generated from snapshots /
  exceptions; every cell starting with `=`, `+`, `-`, `@`, tab or CR is prefixed
  with `'` (CSV injection, threat T-OUT-02). Exports are audited.

## Consequences

Good: payouts are reproducible from snapshots; the ledger is append-only where it
matters; arithmetic is exact.

Bad: `bigint` needs care in JSON (DTO conversion is centralised in
`src/server/money.ts`).

## Fallback

None needed; `numeric(14,0)` would be the alternative if a driver ever mishandled
`bigint`.
