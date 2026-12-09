# ADR 0018 — Matching details and the staged demo seed

- Status: accepted (2026-12-09, M3) — amends [ADR 0009](0009-matching-engine-sql-with-safe-normalisation.md)
  (matching steps) and [ADR 0011](0011-background-jobs-queues-and-cron.md) (jobs)
- Date: 2026-12-09

## Context

Building the matching run (M3.3) and the demo generator (M3.7) settled
details ADR 0009 leaves open, and the demo month's documented numbers
(docs/04 §3: 247 open exceptions in 7 groups, 107 after the `LP-` rule) only
hold with them.

## Decision

- **Rule suggestions run before name suggestions (step 6).** A rule that turns
  a statement number into a key of the book is stronger evidence than a
  similar client name, and it keeps the lines of one format change in one
  group (`unknown_policy:rule:{insurerId}:{op}:{arg}`). Lines in such a group
  carry the candidate policy; the other unknown lines go to name similarity,
  then to `unknown_policy:not_in_book`.
- **Duplicates (step 3) run before the amount checks**, so a re-sent line is
  ignored and never also reported as an amount mismatch.
- **Amount and clawback checks (steps 4–5) cover automatic matches only**
  (`match_method = 'normalized'`). A manual or confirmed match was checked by
  the person who made it in the inbox.
- **Missing payments (step 7) skip policies with a pending suggestion** — an
  open `unknown_policy` (with a candidate) or `suggested_match` exception in
  the period already accounts for that policy's line. A later statement of the
  same period that pays the instalment removes the open `missing_payment`.
- **The import summary pages its lines** by line number (keyset, 100 a page)
  instead of a virtualised grid; TanStack Table/Virtual (ADR 0014) arrive with
  the inbox, where selection and keyboard triage need them.
- **The demo seed runs in stages** (`seed_sandbox`): book, each of the twelve
  history months, then the waiting month's sample files — one queue delivery
  each, each stage queueing the next in its transaction. History statements go
  through the same register → store → parse → chunk → complete path as an
  upload, and are matched by ordinary `match_import` jobs. The generator is
  pure and deterministic (`src/features/demo/seed`); its amounts come from the
  TypeScript twins of the matching SQL, and its name-similarity anomalies are
  checked against a TypeScript twin of `pg_trgm` under both a Unicode and a C
  locale reading of letters.

## Consequences

Good: the demo's manifest is computed from what was injected and verified by
an integration test that imports the generated files; re-matching is
idempotent; each delivery stays far below the Worker CPU limit.

Bad: the Worker now bundles the statement writer and the parser (SheetJS) for
the seed job. The bundle budget (4 MiB gzip, 123 KiB headroom after M1) may not
hold — measured in M9; if it does not, the options are a separate jobs Worker
or pre-generated history files.
