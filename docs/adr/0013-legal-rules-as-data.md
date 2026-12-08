# ADR 0013 — Legal rules as data, with sources and effective dates

- Status: accepted
- Date: 2026-12-08

## Context

Two product features depend on Czech law:

1. **Renewal windows** — the last day a client's notice must reach the insurer so
   that an annual policy does not run another period.
2. **Life-insurance clawback** — how much commission an intermediary may keep
   when a life policy ends early.

Laws change, and a broker (or their auditor) must be able to see where a number
comes from. Verified against consolidated texts on 2026-12-08 (rule texts are
paraphrased; links point to the official consolidated versions):

| Code | Rule (paraphrase) | Source |
|---|---|---|
| `CZ-OZ-2807` | Insurance with regular premium: either party may give notice to the end of the insurance period; a notice delivered later than six weeks before the period ends takes effect at the end of the **following** period. An insurer's notice of life insurance is disregarded. | Civil Code 89/2012 Sb. § 2807 — [e-Sbírka](https://e-sbirka.gov.cz/sb/2012/89/2026-01-01#par_2807) (ELI `/eli/cz/sb/2012/89/2026-01-01/dokument/norma/cast_4/hlava_2/dil_15/oddil_2/pododdil_1/par_2807`), [zakonyprolidi](https://www.zakonyprolidi.cz/cs/2012-89#p2807) |
| `CZ-OZ-2803-2` | Fixed-term insurance agreed to continue: it continues unless a party says, at least six weeks before the term ends, that it does not want it to. | § 2803(2), same sources |
| `CZ-OZ-2805-A` | Either party may give notice within 2 months of conclusion; 8-day notice period. | § 2805(a) |
| `CZ-OZ-2805-B` | Either party may give notice within 3 months of a reported insured event; 1-month notice period (insurer not for life insurance). | § 2805(b) |
| `CZ-ZPOV-24` | Motor third-party liability (zákon 30/2024 Sb., effective 1 Apr 2024): ends also by notice under the Civil Code, plus on end of insurable interest, theft, decommissioning, de-registration. | [zakonyprolidi 2024-30 § 24](https://www.zakonyprolidi.cz/cs/2024-30) |
| `CZ-ZDPZ-50` | Life insurance ending within 5 years of its start (other than by an insured event): the intermediary is entitled at most to the share of the remuneration agreed for the first 5 years equal to started months ÷ 60 (or ÷ agreed term if shorter); excess advances must be returned. Not applied to single-premium policies or level annual remuneration. | Act 170/2018 Sb. § 50 — [zakonyprolidi 2018-170 § 50](https://www.zakonyprolidi.cz/cs/2018-170#p50) |

Non-life clawback has **no statutory rule**: it is contractual (insurer's
commission terms), confirmed by the absence of such a provision in Act 170/2018
Sb. and by [Měšec.cz (2016)](https://www.mesec.cz/clanky/financnim-poradcum-hrozi-vraceni-provizi/).

Open question: how "six weeks before" is counted backwards (Civil Code §§ 605–607
on time limits) was not confirmed from a primary source.

## Decision

- Table `legal_rules` (global, read-only for `kmen_user`): `code`, `title_cs`,
  `title_en`, `summary_en`, `params jsonb` (e.g. `{"notice_weeks": 6,
  "late_notice_effect": "following_period_end"}`, `{"months": 60}`),
  `effective_from`, `effective_to`, `source_url`, `source_eli`,
  `verified_on`. Seeded by migration; changes are new rows with new
  `effective_from`, never edits.
- Domain functions read params by code and effective date; nothing hard-codes
  "42 days".
- **Conservative display:** a policy shows two dates — *notice deadline*
  (`period_end − 6 weeks`, i.e. the same weekday six weeks earlier) and
  *recommended send-by* (deadline minus 5 working days, Czech public holidays
  computed, configurable per org). Copy: "Calculated from § 2807 OZ — not legal
  advice", with the source link one click away.
- Commission agreements reference `CZ-ZDPZ-50` through
  `clawback_method = 'zdpz_50_pro_rata'` for life products; other methods are
  contractual parameters.
- Each rule has a unit test with worked examples (month ends, leap years,
  31-day vs 30-day months, holidays) and a property test (deadline is always
  exactly 42 days before the period end; send-by is a working day ≤ deadline).

## Consequences

Good: transparent, updatable without code changes to the logic, reviewable.

Bad: one more reference table to seed in every environment (migration does it).
