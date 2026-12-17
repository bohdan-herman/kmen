# Domain model, commission arithmetic and synthetic seed data

> Stage: ARCHITECT · 2026-12-08. The engineer implements the generator from this
> spec (`scripts/seed/**`, deterministic). **Every insurer, brokerage, person and
> number here is fictional.** No real company names, logos, colours or
> registration numbers appear in demo data.

## 1. Glossary (Czech → English → in the code)

| Czech (broker usage) | English | Code |
|---|---|---|
| kmen | book of business | `policies` |
| pojistná smlouva, číslo smlouvy | policy, policy number | `policies.policy_number` |
| pojistník | policyholder (client) | `clients` |
| pojistné, běžné / jednorázové | premium, regular / single | `premium_annual_minor`, `payment_frequency` |
| pojistné období, výročí | insurance period, anniversary | `current_period_start/end` |
| výpověď | notice of termination | `notice_deadline` |
| provizní výpis | commission statement | `statement_imports` + `statement_files` |
| získatelská provize | acquisition (first-year) commission | `line_kind = 'acquisition'` |
| následná provize | renewal commission | `line_kind = 'renewal'` |
| storno provize | commission clawback | `line_kind = 'clawback'` |
| samostatný zprostředkovatel / makléř | independent intermediary / broker | the organisation |
| poradce | advisor | `advisors` |
| výplata poradcům | advisor payout | `payout_snapshots` |
| povinné ručení / havarijní pojištění | motor liability / motor hull | `product_line` |
| flotila | fleet policy (many vehicles, one policy) | lines carry `vehicle_ref` |

## 2. Commission arithmetic (normative for code and tests)

All money in haléře (`bigint`), rates in basis points ([ADR 0010](adr/0010-money-and-period-ledger.md)).
`round()` = half away from zero to a whole haléř.

- **Instalments:** `n = {monthly: 12, quarterly: 4, semiannual: 2, annual: 1,
  single: 0}`. An instalment is due in month `M` when
  `monthsBetween(startMonth, M) mod (12 / n) = 0` and the policy is in force in `M`.
  `instalment = round(premium_annual / n)`.
- **Policy year:** `floor(monthsBetween(startMonth, M) / 12) + 1`.
- **Expected regular commission** for a due instalment:
  `round(instalment × (policyYear = 1 ? first_year_rate_bp : renewal_rate_bp) / 10_000)`.
- **Life (upfront acquisition):** in the start month the insurer pays
  `round(premium_annual × acquisition_bp / 10_000)` once (`acquisition_bp`
  typically 7,000–15,000, mirroring the 70–150 % range reported by
  [Měšec.cz](https://www.mesec.cz/clanky/financnim-poradcum-hrozi-vraceni-provizi/));
  renewal commission monthly at `renewal_rate_bp`.
- **Clawback methods** (per commission agreement):
  - `none` — nothing returned;
  - `full_within(W)` — policy ends within `W` months of start → all first-year
    commission paid so far is returned;
  - `linear(W)` — ends after `m < W` months in force → returned
    `round(paid_first_year × (W − m) / W)`;
  - `zdpz_50_pro_rata` (life, statutory, `CZ-ZDPZ-50`) — ends within 60 months
    for a reason other than an insured event, not single-premium → earned
    `= floor(acquisition_paid × min(m, 60) / 60)` where `m` = **started** months
    in force; returned `= acquisition_paid − earned`.
- **Tolerance** for amount checks: `max(100, round(|expected| × 100 / 10_000))`
  haléřů (1 CZK or 1 %).
- **Notice deadline** (`CZ-OZ-2807`, `CZ-OZ-2803-2`): `period_end − 42 days`;
  **send-by** = deadline minus 5 Czech working days (holidays incl. Easter
  computed). Late notice → effective at the end of the following period.

## 3. The demo brokerage

**Javor & Partneři s.r.o.**, Olomouc (fictional). Accounts use the reserved
`example.com` domain.

| Person | Role | Book |
|---|---|---|
| Petra Dvořáková (`petra@example.com`) | owner + office manager | house accounts (~300 policies) |
| Tomáš Krejčí | advisor | ~1,800 policies |
| Lenka Marková | advisor | ~1,700 |
| Ondřej Svoboda | advisor | ~1,700 |
| Jana Horáková | advisor (no login, external tipař) | ~1,500 |

- **Clients:** 2,600 (≈ 2,150 people, 450 companies). Names come from lists of
  common Czech first names and surnames combined at random, and companies are
  invented words + `s.r.o.`/`a.s.`. **Seeded companies have no IČO** (a random
  valid IČO could be a real company); the IČO checksum validator is covered by
  unit tests.
- **Policies:** 7,000 across 11 insurers. Product mix: motor liability 32 %,
  motor hull 14 %, household 16 %, property 10 %, liability 8 %, business 5 %
  (incl. 40 fleet policies with 15–80 vehicles), travel (annual) 5 %, life 8 %,
  accident 2 %. Payment frequency: monthly 45 %, quarterly 20 %, semi-annual
  10 %, annual 25 %; 1 % of life policies single-premium. Start dates spread over
  the last 6 years; 6 % ended in the last 12 months (various end reasons).
- **Commission agreements:** per insurer × product line, e.g. motor liability
  first year 1,200 bp / renewal 800 bp, `linear(12)`; household 2,000 / 1,500,
  `full_within(12)`; life `acquisition_bp` 9,000, renewal 300 bp,
  `zdpz_50_pro_rata`. One agreement change mid-year (rate drop from month −5) to
  exercise effective dating.
- **History:** 12 closed periods (months −12…−1 relative to the seed's anchor
  month) with all statements imported, exceptions resolved and payout snapshots;
  the anchor month is open and its 11 statements are **waiting** as sample files.
- **Volume:** expected instalment lines ≈ 3,900/month + fleet vehicle lines
  ≈ 1,600 + acquisitions ≈ 150 + clawbacks ≈ 60 → **≈ 5,700 lines per month**,
  ≈ 70,000 lines in history.

### Injected anomalies in the waiting month (deterministic)

| Anomaly | Count | Becomes | Demo purpose |
|---|---|---|---|
| Lipová switched its export to `LP-` prefixed numbers | 140 lines | `unknown_policy` group with rule suggestion "strip prefix `LP-`" | the "make it a rule" moment |
| Policies not yet entered in the book | 15 | `unknown_policy` | manual create-and-match |
| Client name close to a book entry, number mistyped | 10 | `suggested_match` | fuzzy suggestion with reasons |
| First-year policies paid at renewal rate | 25 | `amount_mismatch` | claim list |
| Expected instalments not paid | 37 (≈ CZK 41,200) | `missing_payment` | claim list export |
| Clawbacks on policies that are still active | 8 | `unexpected_clawback` | dispute |
| Přístav re-sent last month's lines | 12 | `duplicate_line` | bulk dismiss |
| Horal pads policy numbers to 10 digits | ~450 | nothing (canonical key handles it) | "normalisation just works" |

Total: **247 open exceptions in 7 cause groups** (140 + 37 + 25 + 15 + 12 + 10 + 8).
The two `unknown_policy` causes are separate groups because their `group_key`
differs (Lipová's number shape vs. policies missing from the book).

### Seed manifest — the single source of truth for demo numbers

The generator writes these values into its manifest; the brief's demo script,
the e2e tests and the UI copy use them and nothing else.

| Quantity | Value |
|---|---|
| Lines in the waiting month (11 files) | 5,712 |
| Lines matched after import | 5,535 → **96.9 %** (unknown 155, suggested 10 and duplicates 12 count as not matched) |
| Open exceptions after import | **247 in 7 groups** |
| Missing payments | 37 policies, **CZK 41,200** |
| After "make it a rule" (strip prefix `LP-`) | 140 lines match → **247 → 107** open, 6 groups; matched 5,675 → 99.4 % |
| After the 37 missing payments go to the claim list (*claim raised*) | **107 → 70** open, 5 groups |
| After two amount mismatches are resolved as *claim raised* | **70 → 68** open, 5 groups (15 unknown, 10 suggested, 23 amount mismatch, 8 clawbacks, 12 duplicates) |

## 4. The 11 fictional insurers and their statement formats

All names checked on 2026-12-08 against the ČNB list of insurers in Czechia
(valid 30 Sep 2026, 40 entities —
[ČNB](https://www.cnb.cz/cs/statistika/menova-a-financni-statistika/seznam-ic/))
and a web search: no collisions. Rejected during the check: "Jiskra Direct"
(echoes a real insurer's brand), "Brázda vzájemná" (echoes a real mutual's
name pattern), "Kotva" (a famous Prague brand). In the UI an insurer is
identified by its **three-letter code** (`LIP`, `VLT`, `ROS`, …) in a monospaced
face next to its name — no per-insurer colours, so eleven hues never compete
with the single accent colour, and nothing imitates a real brand.

| # | Insurer (code) | File | Encoding / delimiter | Header layout | Numbers | Dates | Sign / kind | Policy number | Quirks | Statement day |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Lipová pojišťovna, a.s. (`LIP`) | XLSX | — | 3 title rows, then a **two-row merged header** (`Smlouva` over `Číslo` + `Pojistník`) | Excel numbers | Excel serial | negative amounts | `0012345` → in the waiting month `LP-0012345` | footer `Celkem` row | 5th |
| 2 | Vltavín pojišťovna, a.s. (`VLT`) | CSV | UTF-8 **with BOM**, `;` | single header | `1 234,50` with NBSP thousands | `1.2.2026` | leading `-` | `VL/2023/004512` | quoted fields with `;` inside | 4th |
| 3 | Rosnička pojišťovna, a.s. (`ROS`) | CSV | **Windows-1250**, `;` | single header with diacritics (`Částka`, `Pojistník`) | `1234,50` | `01.02.2026` | clawback = **separate `Storno` column `A/N`** with positive amount | `R-77001234` | footer `Celkem;…` | 6th |
| 4 | Horal pojišťovna, a.s. (`HOR`) | XLSX | — | single header | Excel numbers | Excel serial | **type code column** `Z`/`N`/`S` (acquisition / renewal / storno) | text padded to 10 digits `0000123456` | — | 3rd |
| 5 | Brázda pojišťovna, a.s. (`BRZ`) | CSV | UTF-8 no BOM, `,` | **English** header | `1234.50` | ISO `2026-02-01` | negative in **parentheses** `(1234.50)` | `BZ-2024-0045` | — | 7th |
| 6 | Jiskra pojišťovna, a.s. (`JIS`) | XLSX | — | **one sheet per product line** (`Auto`, `Majetek`, `Život`) | Excel numbers | Excel serial | negative amounts | `J123456` | **subtotal row** `Součet` per sheet | 5th |
| 7 | Mlýnská pojišťovna, a.s. (`MLY`) | CSV | **Windows-1250**, `;` | single header | `1 234,50 Kč` (currency suffix) | two-digit year `01.02.26` | **trailing minus** `1 234,50-` | `123-456-789` | empty lines between product blocks | 8th |
| 8 | Skalní pojišťovna, a.s. (`SKA`) | XLSX | — | logo/address block, header on **row 7**, merged `Období od/do` | Excel numbers | text `01.02.2026` | negative amounts | `SK 1234567 01` (vehicle suffix) — saved rules `strip_prefix("SK ")`, `take_before(" ")` | **fleet**: one line per vehicle with `SPZ` column | 6th |
| 9 | Ledňáček pojišťovna, a.s. (`LED`) | CSV (`.txt`) | UTF-8 no BOM, **tab** | single header | `1.234,50` (dot thousands) | ISO | leading `-` | `4512345-K` (check suffix) | — | 4th |
| 10 | Sedmikráska Life, a.s. (`SED`) | XLSX | — | single header | Excel numbers | Excel serial | negative amounts; **upfront acquisition** lines; column `Měsíců trvání` (months in force) | `SL00098765` | life only; § 50 clawbacks | 7th |
| 11 | Přístav pojišťovna, a.s. (`PRI`) | CSV | UTF-8, `;` | single header | `1234,5` (one decimal sometimes) | period column `02/2026` + no line date | leading `-` | `P 2023 004512` (spaces) | **re-sends** previous month's lines | 5th |

Each format gets a **saved mapping template** in the seed (except the waiting
Lipová layout change, which breaks only the policy-number values, not the
columns). One extra fixture, `UNSEEN_LAYOUT.xlsx`, has a layout no template
covers — used to demo manual mapping and the AI mapping suggestion (M8).

## 5. Data sets and sizes

| Data set | Where | Contents | Approx. size |
|---|---|---|---|
| Demo organisation | production branch, rebuilt nightly relative to the current month (ADR 0019) | §3 above | ~120 MB incl. indexes |
| Sandbox ("Load sample brokerage") | production branch, per user, deleted after 7 days; at most 25 at once | 1,500 policies, 3 closed months, 11 waiting files | ~8 MB each |
| Load-test | Neon branch `loadtest`, created for a run and deleted after | 1 large org (10,000 policies, 24 months ≈ 200k lines) + 50 sandbox-size orgs + 60 users | ~400 MB |
| CI fixtures | generated in CI from the same seed | the 11 formats × 3 months, a 50k-row parse benchmark set, edge-case files (empty, BOM-less 1250, zip bomb, formula cells) | ~10 MB, not committed |

The production branch stays under ~450 MB (demo + 25 sandboxes + auth), leaving
room in Neon Free's 1 GB per project for the temporary load-test branch.

## 6. Generator requirements

- Deterministic: `seed` + `anchorMonth` → identical output (snapshot-tested).
- Dates are relative to `anchorMonth`, so the demo never looks stale.
- Writes the book through the data layer (as the org owner, RLS on). History
  lines go through the same ingestion service (zod validation, key
  normalisation, idempotent insert) and the same matching job, so the seed
  exercises the pipeline; history needs no files. Only the waiting month is
  rendered as real XLSX/CSV files (SheetJS write in the job), stored in R2 under
  the org's prefix and shown in the statements screen as "waiting".
- Emits a manifest (counts per anomaly) that e2e tests assert against
  (the manifest table in §3: 5,712 lines, 96.9 % matched, 247 exceptions in 7
  groups, then 107 → 70 → 68 through the demo script).
