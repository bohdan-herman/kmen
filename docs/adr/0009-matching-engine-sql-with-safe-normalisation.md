# ADR 0009 — Matching engine: set-based SQL, a safe normalisation DSL, explainable results

- Status: accepted
- Date: 2026-12-08

## Context

Each statement line must be tied to a policy in the book, checked against the
expected commission, and anything that does not fit must become an exception a
human can resolve — in bulk, with a reason they can read. Policy numbers differ
between the book and the insurer's export (prefixes, slashes, leading zeros,
suffixes). Matching must be re-runnable (a new rule, a corrected policy) without
duplicating exceptions, and must finish 10,000 lines in seconds.

## Considered options

1. **Set-based SQL statements in one transaction per statement file** — chosen.
2. Row-by-row matching in TypeScript in the Queue consumer — simple, but
   10k × N queries, slow and costly.
3. A rules engine / fuzzy matching library in JS over the whole book in memory —
   heavy for 128 MB isolates, hard to explain.

## Decision

### Normalisation (TypeScript, shared by browser and server)

- Canonical key for **every** policy number (book and statement):
  uppercase → remove everything except `A–Z0–9` → strip leading zeros.
- Insurer-specific **normalisation rules** run before the canonical key. Rules are
  a closed DSL — `strip_prefix(literal)`, `strip_suffix(literal)`,
  `remove_chars(set)`, `take_before(separator)`, `take_after(separator)`,
  `ltrim_zeros`, `uppercase` — **no user-supplied regular expressions** (ReDoS,
  threat T-IN-04). Rules are ordered and versioned; the import stores the rule
  version it used.
- The server recomputes `policy_key` on ingest; the browser's value is a
  preview only.

### Matching run (Queue consumer → `withUserTx` as the actor)

One run per statement file (≤ ~10k lines), in one transaction with
`SET LOCAL statement_timeout = '50s'`:

1. **Lock and reset:** `SELECT … FOR UPDATE` the import; clear previous automatic
   results for its lines (manual matches are kept); open exceptions of this import
   are deleted, resolved ones are kept.
2. **Exact key:** join lines to `policies` on `(org_id, insurer_id, policy_key)` →
   `matched`, `match_method = 'normalized'`, `match_reason` records the raw value,
   the key and the rule version.
3. **Duplicates:** same `(org_id, insurer_id, content_hash)` already seen in an
   earlier import → exception `duplicate_line`.
4. **Expected amount:** for matched acquisition/renewal lines, expected =
   `round(premium_base × rate_bp / 10_000)` from the commission agreement in force
   on the line date (first-year vs renewal rate by policy year). Tolerance
   `max(1.00 CZK, 1 %)`; outside → `amount_mismatch` with the delta.
5. **Clawbacks:** negative lines are checked against the policy's end and the
   agreement's clawback method (`linear`, `full_within`, statutory
   `zdpz_50_pro_rata` for life insurance — [ADR 0013](0013-legal-rules-as-data.md));
   unexpected or wrong amount → `unexpected_clawback`.
6. **Suggestions:** still-unmatched lines get a best candidate from the same
   insurer by client-name trigram similarity (`pg_trgm`, GIN index) and premium
   within 2 %; top score ≥ 0.6 with a 0.1 margin → `suggested_match` (never
   auto-accepted); otherwise `unknown_policy`.
7. **Missing payments:** active policies of the insurer with an instalment due in
   the period and no matched line in any import for that period →
   `missing_payment` with the expected amount.
8. **Counters** on the import; status `ready`.

### Rule suggestion (TypeScript, after step 6)

For the import's `unknown_policy` lines, try each single DSL operation (and pairs
of the two most common) against the insurer's set of policy keys; an operation
that makes ≥ 10 lines match uniquely becomes a **suggested rule** attached to the
exception group ("Strip prefix `LP-` → 140 lines would match"). Accepting it
creates the rule and enqueues a re-match of affected imports.

### Idempotency and explainability

- `statement_lines` unique `(import_id, line_no)`; exceptions unique
  `(org_id, dedupe_key)` where `dedupe_key = kind:lineId` or
  `missing_payment:policyId:period` — re-running never duplicates.
- Every line stores `match_method` and `match_reason` (JSON); every exception
  stores `detail` with expected vs actual, the agreement, the rule version and,
  for clawbacks, the legal rule code. The UI renders these as sentences.
- Queue messages carry `jobId`; `job_runs.idempotency_key =
  match:{importId}:{rulesVersion}` makes redelivery a no-op.

## Consequences

Good: a 10k-line file matches in a handful of statements (budget ≤ 5 s DB time
on the load-test data); results are reproducible and explainable; the DSL is
safe to execute on the server.

Bad: SQL holds business logic — mitigated by integration tests on real Postgres
and property tests that compare the SQL expected-amount and proration functions
with their TypeScript twins on random inputs.

## Fallback

If a single run exceeds 50 s, split the run per product line (more transactions,
same statements). If trigram suggestions are too slow, restrict candidates to
the same client surname initial bucket or drop step 6 to "on demand" per group.
