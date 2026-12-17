# Kmen — design direction

> Stage: DESIGN · 2026-12-08. Sources: [00-research.md](00-research.md) (`[Sx]`,
> `[Px]`). Tokens: [`src/styles/tokens.css`](../../src/styles/tokens.css).
> System: [02](02-design-system.md) · Components: [03](03-components.md) ·
> Screens: [04](04-screens.md) · Prototypes: [`prototypes/`](prototypes/).

## 1. What the interface has to feel like

Kmen is where a brokerage's money is counted. Petra spends a long afternoon in
it once a month, on two monitors, with her hands on the keyboard; Tomáš opens it
for thirty seconds in a car park to see whose notice window closes this week.
Neither of them should ever wonder whether a number is right.

**Personality — three words, and the three it must never become**

| Is | Means in practice | Is not |
|---|---|---|
| **Exact** (*přesný*) | Every number aligned, formatted the Czech way, and traceable to its source in one step. Identifiers in a mono face with a dotted zero. No rounding the user did not ask for. | **Playful** — no mascots, jokes, confetti or exclamation marks around money. |
| **Calm** (*klidný*) | One accent colour; status colours only on words that carry status; surfaces separated by tone and hairlines, not by shadows and cards. Errors say what happened and what to do, without alarm. | **Bureaucratic** — no form-like walls of boxes, no ALL-CAPS labels, no codes instead of words. |
| **Quick** (*rychlý*) | Keyboard first; feedback under 100 ms ([P4], [S18]); nothing animates on a key press; work that takes longer shows real progress. | **Flashy** — no gradients, glow, glass, parallax or entrance choreography. |

## 2. Design principles (testable in review)

Each principle comes with a check that a design review performs on the running app.

1. **Every number explains itself.** Any amount, date, match or deadline on
   screen opens its explanation — the statement line, the agreement and rate,
   the normalisation rule, or the legal rule with its source — in **one click or
   one key** (`Enter` / `i`). *Check:* pick ten numbers on five screens; each
   reaches its source in one action. ([P1] method labels, [S21])
2. **The inbox is cleared from the keyboard.** Resolving one exception takes at
   most **two keystrokes** (`e`, then a digit); selection, assignment, snooze,
   search and help all have keys; keyboard actions never wait for an animation.
   *Check:* clear the demo's "Missing payments" group without touching the mouse;
   the visible response to each key appears within one frame. ([S15], [S16], [P3], [P4])
3. **Dense where work happens, plain where people glance.** On a 1440×900
   desktop the book shows **at least 20 rows** above the fold with the identifier
   column frozen; on a 375 px phone the advisor's **next deadline and this
   month's payout are readable in one second** — first thing on screen, ≥ 16 px,
   no horizontal scrolling. ([S22], [S23], [S11])
4. **Money never changes silently.** Every change to money or status shows what
   changed and offers *Undo* for 6 s — or, when it is final (closing a period), a
   confirmation that restates the totals in words. Optimistic updates that fail
   roll back **the affected rows only** and say which and why. *Check:* force a
   version conflict in a 50-row bulk action; exactly the conflicting rows return,
   and the toast names them. ([S14], [S21])
5. **State is honest.** Loading, partial, stale, failed and offline look
   different from empty; nothing says "no data" while it is loading; long work
   shows percent done and can be cancelled. *Check:* throttle to Slow 3G and
   walk the import — no blank panel, no spinner without a label. ([S20], [S24], [S18])

## 3. Information style

- **Words over badges.** Status is a word in the status colour, sometimes with a
  12 px glyph (`●` received, `○` waiting, `—` missing, `!` overdue — drawn as
  Lucide icons, never emoji). Filled pills are reserved for counts in navigation
  and for the single "Demo" marker. ([S1])
- **Insurers are named, not coloured.** Each insurer shows its three-letter code
  (`LIP`, `VLT`, `ROS`) in mono next to its name; there are no per-insurer
  colours — eleven hues would compete with the one accent and mean nothing.
- **Signs, not red.** Clawbacks are normal business: a true minus sign
  (U+2212) in the regular text colour. Red is spent only on money that is
  *missing or short* (underpaid deltas, missing payments) and on overdue dates.
- **Sentences for causes.** Every exception and match is described in one
  sentence built from its `detail` JSON: *"Pojišťovna vyplatila 312,00 Kč,
  očekávali jsme 412,00 Kč (12 % z 3 433,33 Kč, první rok)."*

## 4. Typography

**IBM Plex Sans** for the interface, **IBM Plex Mono** for identifiers (policy
numbers, file names, rule arguments, keyboard keys). Two families, one
superfamily. Both are OFL, on Google Fonts, and self-hosted through
`next/font/google` ([S29], [S35]):

```ts
// src/app/layout.tsx (engineer) — subsets cover Czech (Latin Extended-A).
const plexSans = IBM_Plex_Sans({ subsets: ['latin', 'latin-ext'], weight: 'variable',
  variable: '--font-plex-sans', display: 'swap' });
const plexMono = IBM_Plex_Mono({ subsets: ['latin', 'latin-ext'], weight: ['400', '500'],
  variable: '--font-plex-mono', display: 'swap' });
// <html className={`${plexSans.variable} ${plexMono.variable}`}>
```

Why Plex over the alternatives (evidence in [00 §4](00-research.md#4-experiments-evidence-for-decisions)):

1. **Unambiguous glyphs where money is at stake.** Plex Sans gives capital `I`
   serifs and lowercase `l` a tail; `1` has a flag. In Geist, Inter, Instrument
   Sans, Red Hat Text and Source Sans 3, `I` and `l` are nearly the same shape —
   a real risk in names (*Ilona*, *Illek*) printed next to policy numbers and
   amounts. Plex Mono adds a dotted zero for `LP-0012345`.
2. **Tabular figures by default.** Measured in the browser: Plex Sans figures
   are already tabular, so columns of `1 234 567,50 Kč` align even in a cell
   where a developer forgot `tabular-nums`.
3. **Czech done properly.** The carons of `ť ď ľ` are drawn as the apostrophe
   form Czech typography expects; `ů` and `ě` sit cleanly at 12 px.
4. **Built for dense product UI.** Plex is the face of a design system made for
   data tables ([S23]); at 13 px a typical row is 7 % narrower than in Inter,
   which buys a column before truncation.
5. **One variable file.** `wght` 100–700 (we use 400 / 500 / 600) and `wdth`
   85–100 (held in reserve for narrow phone tables; not used in the MVP).

Inter was not chosen: it is the default of the ecosystem, wider at the same
size, and its `I`/`l` ambiguity is a defect for this product, not a taste.

## 5. Colour concept

- **Neutral, cool, tinted toward the accent** — an 11-step ramp at hue 212 with
  chroma ≤ 0.015, so greys feel of one family with the accent ([S6], [S30]).
- **One accent: *smrk*** (spruce/petrol, `oklch(0.48 0.08 212)` light,
  `oklch(0.76 0.085 212)` dark). It is spent on the primary action of a screen,
  selection, focus and links — nothing else. Chosen from six rendered hues: it is
  distinguishable from success green (150) and info blue (255), and calm enough
  for a ledger ([00 §4]).
- **Semantic colours** — success, warning, danger, info — share one lightness
  per role so none shouts louder than another ([S7]). They colour **words and
  small glyphs**; fills are subtle tints, used for one row or one message.
- **Dark theme designed, not inverted.** Canvas `L 0.185` (never black),
  text `L 0.935` (never white), raised surfaces *lighter* than the canvas, the
  sidebar *darker*; the accent becomes light petrol with dark text on it.
  Hover and press are translucent overlays of the text colour, so they work on
  every surface. Switched with `light-dark()` and `color-scheme` ([S33]).
- **Verified by script**, not by eye: 63 pairs × 2 themes, WCAG 2.2 AA, all pass
  ([02 §2.5](02-design-system.md#25-contrast-verified-by-script)).

## 6. Density

| Context | Rows / targets | Text | Why |
|---|---|---|---|
| Desktop data (book, lines, statements) | 32 px rows default ("Kompaktní"), 40 px option ("Pohodlné") | 13 px cells, 14 px UI | Petra compares across rows; Excel is her baseline ([S23], [P9]) |
| Desktop inbox list | 56 px two-line rows | 14 / 13 px | Cause sentence + amount must both fit |
| Desktop forms, settings | 32 px controls, 640 px column | 14 px | Fewer, larger decisions |
| Tablet (768–1279) | 40 px rows, 40 px controls | 14 px | Touch is likely |
| Phone (< 768) | ≥ 48 px rows and cards, 44 px controls, 8 px gaps | 16 px inputs, 14–16 px text | Thumbs, sunlight, no iOS zoom ([S10], [S11], [S14]) |
| Onboarding, empty states, sign-in | Airy: 24–48 px spacing | 14–16 px, one 30 px headline | First impression, one decision at a time |

## 7. Motion personality

**Instant for keys, brief for overlays, explanatory for change.**

- Keyboard actions (`j/k`, `x`, `e` + digit, arrow keys in grids) have **no
  animation**: focus and selection move in the same frame ([S15], [S16]).
- Overlays (menu, popover, tooltip, dialog, sheet) enter in 150–200 ms with a
  decelerating curve from where they were opened and leave 50 ms faster
  ([S12], [S13]).
- Change that the user should *understand* is animated: the inbox counter runs
  212 → 72 after a rule is accepted, the group collapses, resolved rows slide
  out, the bulk bar rises from the bottom edge. ≤ 300 ms, counters ≤ 400 ms.
- Nothing animates on page load. No parallax, no looping decoration.
- With *reduce motion*, movement becomes a fade and counters jump; durations
  stay so state changes remain perceptible ([S10], [S17]).

## 8. Voice and tone

**Plain, specific, polite, brief.** Czech uses formal *vy* in sentences and the
infinitive on buttons (*Importovat*, *Uložit*), the convention of Czech business
software ([P7]) without its marketing colloquialisms. English uses sentence
case, verbs first, numerals. Every message answers *what happened* and *what
next*; errors never blame and never joke ([S21]). Plurals use ICU rules
(cs: one / few / other — *1 výjimka, 3 výjimky, 212 výjimek*).

| Moment | Čeština | English |
|---|---|---|
| Primary button | Importovat 11 výpisů | Import 11 statements |
| Destructive button | Odepsat 3 výjimky | Write off 3 exceptions |
| Empty state — new brokerage | **Zatím tu nejsou žádné výpisy.** Nahrajte provizní výpis od pojišťovny, nebo si vyzkoušejte ukázkovou kancelář s 1 500 smlouvami. · [Nahrát výpis] [Načíst ukázkovou kancelář] | **No statements yet.** Upload a commission statement from an insurer, or try a sample brokerage with 1,500 policies. · [Upload statement] [Load sample brokerage] |
| Empty state — inbox zero | **Žádné otevřené výjimky.** Všech 5 712 řádků za listopad je spárováno nebo vyřešeno. Další krok: uzavřít období. · [Uzavřít listopad] | **No open exceptions.** All 5,712 lines for November are matched or resolved. Next step: close the period. · [Close November] |
| Error — file | **Soubor „Mlynska_11-2026.csv“ se nepodařilo přečíst.** Vypadá to na kódování Windows-1250, ale 14 řádků obsahuje neplatné znaky. Zkuste kódování změnit, nebo soubor znovu stáhněte z portálu pojišťovny. · [Změnit kódování] | **We couldn't read “Mlynska_11-2026.csv”.** It looks like Windows-1250, but 14 rows contain invalid characters. Try another encoding, or download the file again from the insurer's portal. · [Change encoding] |
| Error — conflict | **2 výjimky mezitím změnila Petra Dvořáková.** Vrátili jsme je do původního stavu; ostatních 48 je vyřešeno. · [Zobrazit 2 výjimky] | **Petra Dvořáková changed 2 exceptions in the meantime.** We put them back as they were; the other 48 are resolved. · [Show 2 exceptions] |
| Error — network | **Bez připojení.** Import je pozastavený u dávky 3 z 6; po obnovení připojení pokračuje sám. | **You're offline.** The import is paused at chunk 3 of 6 and resumes by itself when you reconnect. |
| Confirmation | **Uzavřít listopad 2026?** Výplaty 4 poradcům v celkové výši 486 214,00 Kč se uloží natrvalo. Pozdější opravy půjdou jen jako úprava v dalším období. · [Uzavřít období] [Zrušit] | **Close November 2026?** Payouts to 4 advisors totalling CZK 486,214.00 will be saved permanently. Later corrections can only be adjustments in a following period. · [Close period] [Cancel] |
| Success toast | Pravidlo uloženo · 140 řádků spárováno. [Zpět] | Rule saved · 140 lines matched. [Undo] |
| Success toast (bulk) | 37 výjimek přidáno do reklamace pro Lipovou. [Zpět] | 37 exceptions added to the Lipová claim list. [Undo] |
| Deadline row | Výpověď musí dorazit do **14. ledna** · odeslat do 7. ledna | Notice must arrive by **14 Jan** · send by 7 Jan |
| Legal note | Vypočteno podle § 2807 OZ — výpověď musí dojít alespoň 6 týdnů před koncem pojistného období. Nejde o právní radu. [Zdroj: e-Sbírka] | Calculated from § 2807 of the Civil Code — notice must arrive at least 6 weeks before the insurance period ends. Not legal advice. [Source: e-Sbírka] |
| Demo banner | Sdílená ukázka — data se každou noc obnoví. [Vlastní ukázka na 7 dní] | Shared demo — data resets every night. [Your own sandbox for 7 days] |

### Vocabulary (one word per concept, both languages)

| Concept | cs | en | Never |
|---|---|---|---|
| book of business | kmen | book | databáze smluv |
| policy | smlouva | policy | kontrakt |
| statement | výpis | statement | report |
| line | řádek | line | položka (except in exports) |
| exception | výjimka | exception | chyba, error |
| match / matched | spárovat / spárováno | match / matched | párovat ručně → *ruční spárování* |
| clawback | storno | clawback | vratka |
| claim list | reklamace | claim list | stížnost |
| rule | pravidlo | rule | regex, maska |
| period | období | period | měsíc (in labels) |
| close a period | uzavřít období | close a period | zamknout |
| payout | výplata | payout | mzda |
| advisor | poradce / poradkyně | advisor | agent |
| deadline | termín | deadline | lhůta (only in legal text) |
| notice deadline | výpověď musí dorazit do | notice must arrive by | — |
| send by | odeslat do | send by | — |
| snooze | odložit | snooze | uspat |
| the account a team works in (tenant) | organizace | organisation | kancelář (in labels), firma, workspace |
| the sample data set | ukázková kancelář | sample brokerage | demo organizace |
| the office's own book | vlastní kmen kanceláře | house book | kancelář (alone) |

*Added in the M1 review:* every label, button and system sentence about the
tenant says **organizace** — sign-up field *„Název organizace“* with the
description *„Obvykle název vaší kanceláře, např. Javor & Partneři s.r.o.“*,
*Nová organizace*, *Založit organizaci*. *Kancelář* stays only where it names
the business itself (*ukázková kancelář*, *vlastní kmen kanceláře*).

**Names in sentences.** Czech personal and company names are not declined by
the i18n layer, so a name never fills a slot that needs another case: not
*„Odebrat Tomáš Krejčí?“* or *„Pozvat do Javor & Partneři s.r.o.“*, but
*„Odebrat člena?“* + *„Tomáš Krejčí ztratí přístup…“* (nominative) or a
generic noun before the name (*„do organizace Javor & Partneři s.r.o.“*). No
sentence ends with an organisation name (they end in *s.r.o.*).
