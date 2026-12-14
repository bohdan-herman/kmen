# Kmen — screens

> Stage: DESIGN · 2026-12-08. Components: [03](03-components.md) · Tokens:
> [02](02-design-system.md) · Voice: [01 §8](01-direction.md#8-voice-and-tone) ·
> Sources: [00](00-research.md). Prototypes of the hero screens:
> [`prototypes/`](prototypes/) with screenshots in [`screenshots/`](screenshots/).

## 0. Conventions for every screen

**Widths.** Desktop ≥ 1280 (designed at 1440 × 900), tablet 768–1279
(designed at 768 × 1024), phone < 768 (designed at 375 × 812). Shell per
[02 §4.2](02-design-system.md#42-app-shell-and-grid).

**Data in examples** is the fictional demo brokerage *Javor & Partneři s.r.o.*
([docs/04](../04-domain-and-seed-data.md)): period *listopad 2026* open, 11
statements waiting, advisors Tomáš Krejčí, Lenka Marková, Ondřej Svoboda, Jana
Horáková, manager Petra Dvořáková.

**State definitions** used in every state table:

| State | Meaning | Global rule |
|---|---|---|
| First-run empty | the organisation has no data of this kind yet | teaches + direct action ([03 §20](03-components.md#20-empty-state)) |
| No results | data exists, filters/search hide it | one line naming the filters + *Zrušit filtry* |
| Loading | first load of the route > 300 ms | skeleton matching the layout; nothing before 300 ms ([S14], [S24]) |
| Partial | some of the data is here, some failed or is still computing | show what exists, mark what is missing in place |
| Recoverable error | a request failed; retry can work | section error with *Zkusit znovu*; toolbar and filters stay |
| Unrecoverable error | the page cannot work (not found, crashed) | page error with what to do; never a stack trace |
| Offline | `navigator.onLine === false` or requests fail with network errors | offline banner; reads show the last loaded state; mutations are disabled with the reason, except chunk upload, which pauses and resumes |
| No permission | role cannot use this screen or object | neutral page error; for foreign objects **404**, never 403 (architecture §6.1) |
| Success | the main action finished | result visible in place; toast with Undo where reversible |

**URL as state** ([S14]): filters, sort, search, selected group, open item,
period and density live in the query string; back/forward restores them.

**Global keyboard:** `⌘K`/`Ctrl+K` palette · `/` search on the screen · `?`
shortcuts · `g` then a letter to navigate (03 §25) · `Esc` closes the topmost
layer · `[` toggles the sidebar (tablet).

**Cold start.** The first request after Neon idles can take ~2 s (architecture
§11.1). Skeletons show after 300 ms; after 2 s a line appears under the page
title: *„Probouzím databázi, obvykle do 3 s.“ / “Waking the database, usually
under 3 s.”*

---

## 1. Sign-in, sign-up and invitation

**Purpose:** get in, or try the demo in one click. **Primary action:**
*Přihlásit se* (sign-in) / *Vytvořit účet* (sign-up).

**Hierarchy:** 1) the form; 2) demo accounts; 3) one sentence on what Kmen does;
4) language switch.

**Layout**

```
1440                                                    768                          375
┌──────────────────────────────┬─────────────────────┐  ┌────────────────────────┐   ┌──────────────────┐
│ Kmen                          │                     │  │ Kmen                   │   │ Kmen        CS/EN│
│                               │ Vyzkoušejte ukázku  │  │ Provizní výpisy        │   │ Provizní výpisy  │
│ Provizní výpisy od 11         │ ─────────────────── │  │ spárované za odpoledne │   │ spárované za     │
│ pojišťoven spárované          │ Petra · manažerka   │  │ ┌────────────────────┐ │   │ odpoledne        │
│ za odpoledne.                 │ [Vstoupit jako      │  │ │ E-mail             │ │   │ [E-mail        ] │
│                               │  manažerka]         │  │ │ Heslo              │ │   │ [Heslo         ] │
│ ┌ E-mail ──────────────────┐  │ Tomáš · poradce     │  │ │ [Přihlásit se]     │ │   │ [Přihlásit se  ] │
│ ┌ Heslo ──────────[Zobrazit]┐ │ [Vstoupit jako      │  │ └────────────────────┘ │   │ ───────────────  │
│ [Přihlásit se]                │  poradce]           │  │ Vyzkoušejte ukázku     │   │ Vyzkoušejte      │
│ Nemáte účet? Vytvořit účet    │ Sdílená data, každou│  │ [Manažerka] [Poradce]  │   │ ukázku           │
│                               │ noc se obnoví.      │  └────────────────────────┘   │ [Jako manažerka ]│
│ CS · EN                       │                     │                               │ [Jako poradce   ]│
└──────────────────────────────┴─────────────────────┘                               └──────────────────┘
```

(*Zobrazit* is the Lucide `eye` icon in a 32 px ghost button with the
accessible name *Zobrazit heslo*.) Desktop: two columns (the headline and form
column is `max-w-dialog-sm` — 400 px — left at 40 % of width, demo panel on
`bg-sunken` right). No hero illustration, no feature cards, no logo wall.
Headline `text-3xl` is the only 30 px text in the product.

*Changed in the M1 review (2026-12-08):* the column was `max-w-[360px]`, an
arbitrary value outside 02 §12; the build uses the `dialog-sm` token (400 px)
and the difference is invisible in a left-aligned column, so the token wins.
Until the demo accounts exist (roadmap M7.3) the page is the left column alone;
the right panel is added then, not as an empty placeholder.

**States**

| State | Spec |
|---|---|
| First-run / default | empty form, focus in e-mail; demo panel visible |
| Loading | button `aria-busy`, label unchanged (*Přihlašuji…* in the live region) |
| Validation | e-mail format on blur; password ≥ 12 chars on sign-up with a live counter: while typing, the description reads *„Aspoň 12 znaků · ještě 3 znaky“* in `text-fg-muted` (not an error); after blur or submit a short password becomes the error *„Heslo musí mít aspoň 12 znaků, chybí ještě 3.“*; breached-password list → *„Toto heslo se objevilo v únicích dat. Zvolte jiné.“* On submit with errors: focus the first invalid field; with more than three errors also show the summary block above the form (03 §2, §22) |
| Wrong credentials | neutral, above the form: *„E-mail nebo heslo nesouhlasí.“* (never which one); e-mail kept, password cleared, focus in password |
| Rate-limited | *„Příliš mnoho pokusů. Zkuste to znovu za 60 s.“* with a countdown |
| Duplicate e-mail on sign-up | neutral: *„Pokud účet s tímto e-mailem existuje, přihlaste se.“* (US-01) |
| Turnstile failed | *„Ověření se nepovedlo. Obnovte stránku a zkuste to znovu.“* |
| Offline | banner; submit disabled with tooltip |
| Unrecoverable | auth service down → *„Přihlášení teď nefunguje. Zkuste to za pár minut.“* + status code `text-xs` |
| No permission | n/a |
| Success | redirect to overview; sign-up → empty overview (§2 first run) |

**Invitation accept** (`/invite/[token]`): one card-free column: *„Petra
Dvořáková vás zve do organizace Javor & Partneři s.r.o. jako poradce Tomáš
Krejčí.“* (organisation and advisor names in `font-medium`, each wrapped in
`whitespace-nowrap` when shorter than 40 characters so *s.r.o.* never starts a
line) + sign-in/sign-up inline + [Přijmout pozvánku]. Signed in: *„Přihlášeni
jako ondrej@svoboda-finance.cz. Nejste to vy? [Přihlásit se jiným účtem]“* —
the link signs out and returns to the same invitation. Expired: *„Pozvánka
vypršela 15. 12. 2026. Požádejte o novou.“* Used: *„Pozvánka už byla
použita.“* No password-reset e-mails exist in the MVP: *„Zapomněli jste heslo?
Požádejte vlastníka organizace o odkaz pro obnovení.“* — this sentence may be
shown only while the owner can actually create that link (§11 Members, *Odkaz
pro obnovení hesla*).

**Keyboard:** `Enter` submits; demo buttons are reachable in tab order after
the form. Password managers and paste work (WCAG 3.3.8).

**Copy (en):** *Commission statements from 11 insurers, matched in an afternoon.*
· *Sign in* · *Try the demo* · *Enter as manager* · *Enter as advisor* ·
*Shared data, reset every night.*

**Edge content:** e-mail of 254 chars wraps inside the field; Czech IDN
domains (`petra@javor-partneři.cz`) accepted.

---

## 2. Overview (Přehled)

**Purpose:** what needs me this week. **Primary action:** the first open task
(usually *Importovat 11 výpisů* or *Otevřít výjimky*).

**Hierarchy (manager):** 1) next step sentence + button; 2) four figures:
statements received/expected, open exceptions, deadlines this week, missing
commission found this period; 3) this week's deadlines (5 rows); 4) period
status with the close button.

**Hierarchy (advisor):** 1) *next deadline* (client, date, days); 2) this
month's payout estimate; 3) own open exceptions; 4) deadlines list.

**Layout**

```
1440
┌ Přehled · listopad 2026 ▾ ───────────────────────────────────────────────────────────┐
│ Přišlo 11 výpisů za listopad. Import a párování trvá asi minutu.  [Importovat 11 výpisů]│
│                                                                                       │
│ Výpisy        Výjimky       Termíny tento týden     Chybějící provize                  │
│ 11 / 11       —             3                       —                                 │  figures: text-2xl,
│ čekají na     po importu    2 výpovědi, 1 výplata   po importu                        │  hairline separators,
│ import                                                                                │  no cards
│ ─────────────────────────────────────────────────────────────────────────────────────│
│ Tento týden                                       Období listopad 2026                 │
│ Út 8. 12.  Výplata poradcům               Petra   │ Otevřené · 0 % spárováno           │
│ Čt 10. 12. Výpověď: Kučerová Hana — odeslat do    │ Výpisy 0 / 11 · Výjimky —          │
│ Pá 11. 12. Výpis Mlýnská po termínu               │ [Uzavřít období] (disabled: reason)│
│ [Všechny termíny →]                                                                   │
└───────────────────────────────────────────────────────────────────────────────────────┘
768: figures 2 × 2; "Tento týden" and "Období" stack.
375 (advisor):
┌──────────────────────┐
│ Přehled              │
│ Nejbližší termín     │
│ Kučerová Hana        │  text-lg
│ Výpověď do 14. 1.    │
│ odeslat do 7. 1.     │
│ za 30 dní         ›  │
│ ──────────────────── │
│ Výplata za listopad  │
│ 38 412 Kč (odhad)    │  text-2xl
│ ──────────────────── │
│ Moje výjimky  4    › │
│ Termíny tento týden 2› │
└──────────────────────┘
```

**States**

| State | Spec |
|---|---|
| First-run empty (new brokerage) | Title *„Vítejte v Kmeni.“*; three numbered steps as text: *1. Přidejte pojišťovny · 2. Nahrajte výpis · 3. Vyřešte výjimky*; actions [Načíst ukázkovou kancelář] (primary — fastest way to see value, US-04) and [Přidat pojišťovnu]; one sentence on the sandbox: *„Ukázka se vytvoří jako samostatná organizace a za 7 dní se smaže.“* **Interim (until M5/M7, accepted in the M1 review):** both actions disabled; the reason (*„Ukázková kancelář a správa pojišťoven přibudou v dalších verzích.“*) sits directly under them and the sandbox sentence is hidden while the action cannot run; the owner's [Pozvat kolegy] is a `secondary` button in the same row, so the screen has one action that works |
| Sandbox being created | progress block: *„Vytvářím ukázkovou kancelář · 1 500 smluv · krok 3 z 5 (výpisy)“* with a determinate bar; leave allowed; done → *„Hotovo. [Otevřít ukázku]“* (≤ 60 s) |
| Sandbox cap reached | *„Právě běží 25 ukázek, víc najednou neumíme. Zkuste to za hodinu, nebo si projděte sdílenou ukázku.“* [Otevřít sdílenou ukázku] |
| No results | n/a (period switcher shows only periods that exist) |
| Loading | skeleton: sentence line, 4 figure blocks, 5 rows |
| Partial | a figure that failed shows `—` with *„nepodařilo se načíst · zkusit znovu“* under it; others render |
| Recoverable error | section errors per block |
| Unrecoverable | org not found → 404 page |
| Offline | banner; figures show last loaded values with *„stav k 14:02“* |
| No permission | advisor sees the advisor variant; never manager figures |
| Success (inbox zero) | next-step sentence becomes *„Všechny výjimky jsou vyřešené. Můžete uzavřít listopad.“* [Uzavřít listopad] |

**Microinteractions:** figures update with the counter animation (`dur-5`)
when returning from an action; the *missing commission found* figure is the
emotional payoff — `text-2xl font-semibold`, no colour (it is good news, not a
warning).

**Copy (en):** *11 statements for November arrived. Importing and matching
takes about a minute.* · *Statements · Exceptions · Deadlines this week ·
Missing commission found* · *Welcome to Kmen.*

**Edge:** 0 deadlines → *„Tento týden žádné termíny.“* with the next one
*„Nejbližší: 14. 1. (výpověď)“*; 15 insurers → *15 / 15*; missing commission
`1 234 567,00 Kč` fits (figure blocks ≥ 200 px).

*Changed in the M9 review (2026-12-10):*
- **No counter animation** on the figures and **no *„stav k 14:02“* label**
  offline (accepted deviation): the figures change between visits, not in
  place, so a count-up explains nothing; offline, the banner already says the
  page is not live.
- **Period block:** *Období listopad 2026 · Otevřené · 96,9 % spárováno* +
  [Otevřít období] (`secondary`). The close action lives on the period page
  (§9.2, enabled even with open exceptions — the dialog offers the choice) and
  in the inbox-zero sentence above; "disabled with a reason" contradicted §9.2.
- **Tento týden** counts due dates from Monday to Sunday of the current week
  only. Overdue items are a second line under the figure (*„+ 439 po termínu“*,
  link to *Termíny* filtered to overdue) and never fill the five rows. The
  advisor's *Nejbližší termín* is the earliest **upcoming** actionable deadline
  (renewal send-by first), never an overdue clawback expectation.
- **Chybějící provize** is the sum of missing payments — the same number as the
  inbox's *chybí* (docs/04 §3: 41 200 Kč); shortfalls from amount mismatches
  go to a muted line under it (*„+ 1 756,55 Kč v rozdílech částek“*).

---

## 3. Statements (Výpisy) — library grid

**Purpose:** see which statements arrived for which month and import the
waiting ones. **Primary action:** *Importovat N výpisů* (selects all waiting).
Managers only (advisors: 404 → *„Tuto část vidí jen manažeři.“*).

**Hierarchy:** 1) the current month column with waiting/missing states;
2) the primary button; 3) earlier months; 4) per-file details.

**Layout**

```
1440
┌ Výpisy ─────────────────────────────────────────── [Nahrát soubory] [Importovat 11 výpisů] ┐
│ Pojišťovna           Den  │ čer 26 │ čec 26 │ srp 26 │ zář 26 │ říj 26 │ lis 26          │
│ LIP Lipová            5.  │   ●    │   ●    │   ●    │   ●    │   ●    │ ○ čeká          │
│ VLT Vltavín           4.  │   ●    │   ●    │   ●    │   ●    │   ●    │ ○ čeká          │
│ MLY Mlýnská           8.  │   ●    │   ●    │   ●    │   ●    │   ●    │ ! po termínu    │
│ …11 rows, 32 px, months right-aligned; the open month column is wider (160 px)          │
│ Legenda: ● přijato a spárováno · ○ čeká na import · — chybí · ! po termínu (den + 3 dny) │
└──────────────────────────────────────────────────────────────────────────────────────────┘
Cell click → popover: file name, size, uploaded by/when, rows, matched %, [Stáhnout originál] [Otevřít import].
768: 3 most recent months; horizontal scroll for older with the insurer column frozen.
375: list per insurer for the selected month (month switcher on top):
  LIP Lipová · ○ čeká na import · Lipova_2026-11.xlsx · 1 412 řádků      ›
```

**States**

| State | Spec |
|---|---|
| First-run empty (no insurers) | *„Nejdřív přidejte pojišťovny, se kterými spolupracujete.“* [Přidat pojišťovnu] [Načíst ukázkovou kancelář] |
| First-run (insurers, no files) | grid with all cells `—`; the open month shows a drop zone row above the grid |
| No results | filter *jen chybějící* with none → *„Všechny výpisy za listopad 2026 jsou tady.“* |
| Loading | skeleton grid 11 × 6 |
| Partial | a file uploaded but the import failed → cell `! import selhal` (danger) with the reason in the popover |
| Recoverable error | section error |
| Unrecoverable | 404 |
| Offline | upload disabled; grid shows last state |
| No permission | advisor → neutral page *„Tuto část vidí jen manažeři.“* |
| Success | after import cells turn `● 96,9 %` (matched %) |

**Keyboard:** grid navigation by arrows (APG grid), `Enter` opens the cell
popover, `i` imports all waiting.

**Copy (en):** *Statements · Upload files · Import 11 statements · received and
matched · waiting for import · missing · overdue (statement day + 3 days)*.

**Edge:** an insurer added mid-year shows `·` (not expected) before its start;
an insurer with two files in one month shows `●²` with both in the popover;
a 15 MB file shows its size `15,0 MB`.

---

## 4. Import (Importovat výpisy) — signature flow

**Purpose:** turn files into matched lines in about a minute, with nothing
uploaded that the user has not seen. **Primary action:** *Importovat N výpisů*.

**Steps on one page** (no wizard pages; each file progresses independently):
1. Choose files (drop zone or from the library's waiting files).
2. Detection per file: insurer, template, encoding → *ready* or *needs
   insurer* / *needs mapping*.
3. Preview: first 50 rows of the selected file with row errors.
4. Import: upload in chunks + original file → matching → summary.

**Hierarchy:** 1) per-file status list (what is ready, what needs me);
2) the preview of the focused file; 3) totals (rows, amount sum, errors);
4) the import button.

**Layout**

```
1440
┌ Importovat výpisy · listopad 2026 ──────────────────────────────────── [Zrušit] [Importovat 11 výpisů] ┐
│ ┌ Soubory (11) ─────────────────────────────────┐ ┌ Náhled: Lipova_2026-11.xlsx ───────────────────────┐ │
│ │ ✓ LIP Lipova_2026-11.xlsx    1 412 ř. 0 chyb  │ │ List „Provize“ · záhlaví řádky 4–5 · šablona      │ │
│ │ ✓ VLT Vltavin_11_2026.csv      618 ř. 0 chyb  │ │ „Lipová 2025“ · Excel                              │ │
│ │ ! ROS Rosnicka_2026-11.csv     612 ř. 2 chyby │ │ ┌──┬──────────────┬──────────────┬────────┬──────┐│ │
│ │ ✓ HOR Horal_listopad.xlsx      804 ř.         │ │ │# │ Číslo smlouvy│ Pojistník    │Druh    │Částka││ │
│ │ ? UNSEEN_LAYOUT.xlsx  Neznámý formát [Namapovat]│ │ │1 │ LP-0012345   │ Dvořáková J. │násl.   │412,00││ │
│ │ …                                             │ │ │… 50 rows, row errors highlighted in place        ││ │
│ │ Celkem 5 712 řádků · 2 184 310,40 Kč          │ │ └─────────────────────────────────────────────────┘│ │
│ └───────────────────────────────────────────────┘ └────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────┘
During import (prototype [`prototypes/import.html`](prototypes/import.html)) the left
pane is the per-file progress list — status word + glyph, rows, and a thin
progress bar **only** on files that are uploading or matching (done and queued
files carry text, not bars) — and the right pane shows the focused file: the
four pipeline steps (*Načteno ✓ · Nahráno ✓ · Párování krok 6 z 8 · Hotovo*),
the counts (*610 řádků se importuje · 2 přeskočeny kvůli chybě · 182 412,40 Kč*)
and the preview with error rows tinted `danger-subtle` and explained in place.
Preview headers show the field each column maps to, with the file's own header
in mono underneath only when it differs.
768: file list on top, preview below (collapsible).
375: file list only; tapping a file opens the preview as a full-screen sheet with a horizontally scrollable table.
```

**Per-file states** (03 §27) and their copy:

| File state | cs | en |
|---|---|---|
| reading | Načítám… 64 % | Reading… 64% |
| ready | 1 412 řádků · bez chyb | 1,412 rows · no errors |
| ready with errors | 612 řádků · 2 řádky s chybou (budou přeskočeny) [Zobrazit] | 612 rows · 2 rows with errors (will be skipped) [Show] |
| needs insurer | Od které pojišťovny je soubor? [Vybrat ▾] | Which insurer is this from? [Choose ▾] |
| needs mapping | Neznámý formát. [Namapovat sloupce] | Unknown layout. [Map columns] |
| encoding doubt | Vypadá to na Windows-1250. [Změnit kódování ▾] | Looks like Windows-1250. [Change encoding ▾] |
| duplicate file | Tento soubor už byl nahrán 6. 12. 2026. [Otevřít import] | This file was already uploaded on 6 Dec 2026. [Open import] |
| uploading | Nahrávám · dávka 4 z 5 | Uploading · chunk 4 of 5 |
| paused | Pozastaveno — bez připojení. Pokračuje samo. | Paused — offline. Resumes by itself. |
| matching | Párování · krok 6 z 8 | Matching · step 6 of 8 |
| done | Hotovo · 97,1 % spárováno · 18 výjimek | Done · 97.1% matched · 18 exceptions |
| failed | Import selhal: součet částek nesedí (server 812 400,00 Kč, soubor 812 412,00 Kč). [Zkusit znovu] | Import failed: amount totals differ (server CZK 812,400.00, file CZK 812,412.00). [Retry] |
| too large / not a spreadsheet | Soubor má 22 MB; limit je 15 MB. · Soubor není XLSX ani CSV. | The file is 22 MB; the limit is 15 MB. · The file is not XLSX or CSV. |

**Screen states**

| State | Spec |
|---|---|
| First-run empty | drop zone fills the page: *„Přetáhněte sem provizní výpisy, nebo je vyberte. XLSX nebo CSV, nejvýš 15 MB.“* + [Vybrat soubory]; below: *„Nemáte po ruce výpis? [Použít ukázkové soubory]“* |
| No results | n/a |
| Loading | worker loading (≤ 300 KB chunk) → files show *Připravuji čtečku…* |
| Partial | some files ready, some need mapping: the import button reads *Importovat 10 výpisů* and the excluded file stays in the list with its action |
| Recoverable error | per file (table above); a failed chunk retries 3× with backoff before showing the error |
| Unrecoverable | worker crashed / browser without module workers → *„Tento prohlížeč neumí číst výpisy na pozadí. Použijte aktuální Chrome, Edge, Firefox nebo Safari.“* |
| Offline | upload pauses per file, resumes from the last confirmed chunk (ADR 0008) |
| No permission | advisor → 404 page |
| Success | summary: *„5 712 řádků · 96,9 % spárováno · 247 výjimek v 7 skupinách“* + [Otevřít výjimky] (primary) + per-insurer table (matched %, exceptions) |

**Microinteractions:** per-file progress bars (`dur-5`, never backwards);
a file's row settles into *Hotovo* with a check glyph — no confetti; the
summary counters count up (`dur-5`). Parsing is in a worker, so the main
thread stays free; the line *„… načteno za 0,6 s v prohlížeči“* is the
performance story for demo visitors.

**Keyboard:** `↑/↓` move between files, `Enter` previews, `m` opens the mapper
for the focused file, `⌘↵` imports.

**Edge:** 200,000-row file → preview still shows 50 rows, totals stream in;
policy numbers with leading zeros shown raw (`0000123456`) with the key in the
explanation; client names with diacritics from Windows-1250 must render
(*Řezníček Tadeáš*); a sheet named *„Život“*; formula cells shown as their
values with a note *„buňka obsahuje vzorec — použita hodnota“*.

### 4.1 Column mapper (unseen layout, US-12, M8)

Full-width dialog `dialog-lg` (desktop) / full-screen sheet (phone).

```
┌ Namapovat sloupce — UNSEEN_LAYOUT.xlsx ──────────────────────── [Navrhnout mapování] ┐
│ Pojišťovna [LED Ledňáček ▾]  List [Výpis ▾]  Záhlaví: řádek [6 ▾] až [6 ▾]              │
│ ┌──────────────┬──────────────┬──────────────┬──────────────┬──────────────┐            │
│ │ Číslo smlouvy│ (nepoužít) ▾ │ Částka ▾     │ Druh řádku ▾ │ Datum ▾      │ ← field per column
│ │ Vysoká ●●●   │              │ Střední ●●○  │ Nízká ●○○    │ Vysoká ●●●   │   (after suggestion)
│ ├──────────────┼──────────────┼──────────────┼──────────────┼──────────────┤
│ │ 4512345-K    │ Horáková J.  │ 1.234,50     │ N            │ 2026-11-04   │ ← raw cells, mono
│ └──────────────┴──────────────┴──────────────┴──────────────┴──────────────┘
│ Formát čísel [1.234,50 ▾]  Datum [RRRR-MM-DD ▾]  Záporné [−1 234 ▾]  Storno [sloupec Druh = S ▾] │
│ Náhled: 50 řádků · 3 s chybou: řádek 12 — „12,4,0“ není číslo.                             │
│ Chybí povinné pole: Částka.                                    [Zrušit] [Uložit šablonu]  │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

Required fields: policy number, amount, kind (or sign rule), date or period.
The preview re-validates on every change (< 100 ms, worker). Errors are next
to the column they concern. AI suggestion states: [03 §32](03-components.md#32-ai-mapping-suggestion-m8--the-only-ai-in-the-product).
Phone: one column at a time (swipe-free *Předchozí / Další sloupec* buttons).

*M9 review (2026-12-10, accepted):* [Navrhnout mapování] is the first element of
the dialog **body**, directly above its disclosure sentence (*„Odešle záhlaví a
10 anonymizovaných řádků …“* + [Co se odešle?]), not in the header — the header
cannot hold the sentence, and the button must not be separated from it.
Required-field messages are a neutral checklist (*„Ještě chybí: Číslo smlouvy,
Částka.“*, `text-fg-muted`) until the first *Uložit šablonu*, then errors.

---

## 5. Import summary and statement lines (Řádky)

**Purpose:** see every line of an import or period, how it was matched, and
why. **Primary action:** none (exploration); *Otevřít výjimky* when exceptions
exist.

**Layout (1440):** header with the import's facts (*Lipová · listopad 2026 ·
1 412 řádků · 98,9 % spárováno · šablona „Lipová 2025“ v. 4 · nahrála Petra
Dvořáková 8. 12. 14:02 · [Stáhnout originál]*), a proportion bar (matched /
exceptions / ignored), then the lines grid (compact, virtualised): `# · Číslo
smlouvy (raw) · Klient · Druh · Datum · Pojistné · Částka · Očekáváno · Rozdíl
· Stav · Způsob`. Clicking a row opens a 480 px side panel with the explanation
([03 §30](03-components.md#30-explanation-product-pattern-why)) and the raw
source cells. 768: panel becomes a sheet. 375: horizontally scrollable table
with `#` and policy number frozen (03 §9.5 exception).

**States:** first-run empty → *„Zatím nebyl importován žádný výpis.“*
[Importovat výpisy]; no results → names filters; loading → 12 skeleton rows;
partial → matching still running: rows show *párování…* in Stav, header shows
the step; recoverable/unrecoverable/offline/permission as §0 (advisors see only
lines of their own book; the import header is hidden for them); success n/a.

**Keyboard:** grid keys; `Enter` opens the panel; `i` toggles the explanation.

**Edge:** 70,000 rows of a year → virtualised, total in the footer
(*69 842 řádků · 25 614 230,10 Kč*); raw values up to 60 chars truncate with a
tooltip; amounts like `−1 234 567,89 Kč` fit the 140 px amount column.

---

## 6. Exceptions inbox (Výjimky) — hero screen

**Purpose:** clear every exception of the period, fast, in bulk where
possible, and leave nothing that would recur next month. **Primary action:**
resolve the selected exception(s) (`e`). Group-level primary: *Vytvořit
pravidlo* when a rule is suggested.

**Hierarchy:** 1) groups with cause and count (where the work is); 2) the
active exception's explanation and the one decision it needs; 3) the source
row and candidate policy; 4) filters; 5) totals.

**Layout — 1440 × 900 (split view, [03 §33](03-components.md#33-split-view-inbox))** —
prototype: [`prototypes/inbox.html`](prototypes/inbox.html), screenshots
`screenshots/inbox-{375,1440}-{light,dark}.png`.

```
┌ sidebar ┬ Výjimky  listopad 2026 ▾                                                          ┐
│         ├ Sdílená ukázka — data se každou noc obnoví. Vlastní ukázka na 7 dní            ✕ │
│         ├ 247 otevřených · chybí 41 200 Kč  Pojišťovna ▾ Druh ▾ Poradce ▾ Přiřazeno ▾  [Hledat /] ? │
│         │┌ list 560 px (bg-sunken) ───────────────┐┌ detail (bg-canvas) ──────────────────────┐│
│         ││› ? Lipová — změnil se formát čísla  140││ ◌ Chybějící platba · 1 z 37        ↑  ↓   ││
│         ││  ☰ Odebrat předponu LP- → spáruje všech ││ Nepřišla platba za listopad              ││
│         ││    140                [Vytvořit pravidlo R]││ VL/2023/004512 · Novotný Martin · …     ││
│         ││⌄ ◌ Chybějící platby  37  chybí 41 200 Kč││ Očekáváno 318,40 │ Přišlo 0,00 │ Chybí −318,40 ││
│         ││▌☐ Novotný Martin            318,40 Kč  ││ Proč je tu tato výjimka                  ││
│         ││   VL/2023/004512 · Domácnost VLT·LM·2 h││ Smlouva je aktivní a za listopad měla    ││
│         ││ ☑ Kučerová Hana           1 126,00 Kč  ││ přijít následná provize 318,40 Kč — 15 % ││
│         ││ ☑ Procházka Lukáš         2 040,00 Kč  ││ z měsíčního pojistného 2 122,67 Kč …     ││
│         ││ ☑ Autodoprava Valenta s.r.o. 3 412,20 Kč││ Rozhodnutí                               ││
│         ││ ☐ Truhlářství Ořech s.r.o.  980,00 Kč  ││ [Do reklamace C] [Vyřešit jinak ▾ E] │ Přiřadit A  Odložit S ││
│         ││ … 9 rows, then „Zobrazit všech 37“     ││ Platby za posledních 5 měsíců (table)    ││
│         ││› ⚖ Rozdíl v částce — …            25   ││ Otevřít smlouvu v kmeni ›  Výpis Vltavínu ›││
│         ││ ┌ ✕ 3 vybrané · 6 578,20 Kč [Do reklamace C] Vyřešit E ⋯ ┐ ││                    ││
└─────────┴┴────────────────────────────────────────┘└──────────────────────────────────────────┘
```

(Glyphs in the wireframe stand for the Lucide icons of
[02 §9](02-design-system.md#9-icons).)

**One primary per view:** with no selection the detail's main decision (*Do
reklamace* for a missing payment) is the accent button; as soon as rows are
checked, the bulk bar owns the accent button and the detail's decisions turn
secondary (as in the prototype).

**Counts in the copy** follow the anomaly table in
[docs/04 §3](../04-domain-and-seed-data.md): 140 + 37 + 25 + 15 + 12 + 10 + 8 =
**247 exceptions in 7 cause groups**, the same manifest the brief's demo script uses
(247 → 107 → 70 → 68). The UI only renders what the manifest produces.

**768:** list only (full width, 56 px rows); selecting a row opens the detail
as a page with a back button; bulk bar at the bottom.
**375:** list grouped, rows 72 px (three lines: cause + amount, identifiers,
assignee + age); tapping a row opens the detail full-screen; decisions as a
sticky bottom row of 44 px buttons (*Do reklamace · Odepsat · Více*);
selection mode via *Vybrat* in the top bar or long-press; bulk bar full-width
above the tab bar.

**Group-level actions**

| Group | Group header action | What happens |
|---|---|---|
| Unknown policy with a suggested rule | *Vytvořit pravidlo „odebrat předponu LP-“* | preview dialog: *„Pravidlo by spárovalo 140 z 140 řádků. Bude platit i pro další výpisy Lipové.“* [Vytvořit pravidlo] → optimistic: group shows *Přepárovávám…*, counter runs 247 → 107, group fades and the groups below move up (`dur-4`); failure → group returns, toast with reason |
| Missing payments | *Vybrat skupinu* → *Do reklamace* | adds to the insurer's claim list; [Exportovat reklamaci (CSV)] appears in the group header |
| Suggested matches | *Potvrdit vybrané návrhy* | shows similarity (*jméno 0,82 · pojistné −1,2 %*) per row |
| Duplicates | *Vybrat skupinu* → *Není problém* | resolution `not_an_issue` |

*M9 review (2026-12-10):*
- **Long groups (accepted deviation).** Each group renders its first 9 rows and
  *„Zobrazit všech 140 · dalších 131“* loads the rest (keyset) instead of a
  virtualised list; fine up to the 1 000-item bulk limit. **Selection is never
  limited to rendered rows:** `Shift+x` and *Vybrat skupinu* select the group by
  its key and the current filters; the bulk bar shows the group's full count and
  sum (*„37 vybraných · 41 200,00 Kč“*).
- **Split (accepted):** fixed list width 40 % (min 420 px), no draggable divider
  in the MVP; both panes fill the height below the toolbar and scroll on their own.
- **Phone (unchanged, required):** compact header, *Filtry (n)* sheet, detail
  full-screen with the sticky decision row.
- **Primary decision per kind:** missing payment, amount mismatch → *Do
  reklamace*; unexpected clawback → *Rozporovat* (claim); unknown policy with a
  candidate → *Spárovat s …* (resolution *Spárováno ručně*), without one →
  *Založit smlouvu*; suggested match → *Potvrdit návrh*; duplicate → *Není
  problém*. The rule (*Vytvořit pravidlo R*) stays the group-level primary.
- **Default period:** the oldest open period that has statements or exceptions,
  otherwise the newest open one; *Uzavřít …* is offered only for a month that
  has ended.

**Resolutions** (the `e` menu, digits as shortcuts): `1` Spárováno ručně ·
`2` Rozdíl přijat · `3` Do reklamace · `4` Odepsat · `5` Není problém. Notes
optional (≤ 500 chars).

**States**

| State | Spec |
|---|---|
| First-run empty (no imports) | *„Výjimky vznikají při párování výpisů. Zatím nebyl importován žádný.“* [Importovat výpisy] |
| Inbox zero | list pane: *„Žádné otevřené výjimky. Všech 5 712 řádků za listopad je spárováno nebo vyřešeno.“* [Uzavřít listopad]; detail pane: summary of what was resolved this period (*„Do reklamace 37 · odepsáno 4 · pravidla 1“*) — quiet, no illustration |
| No results | *„Žádná výjimka neodpovídá filtrům Pojišťovna: ROS a Přiřazeno mně.“* [Zrušit filtry] |
| Loading | group headers + 8 skeleton rows; detail pane skeleton (title, 3 lines, buttons) |
| Partial | matching still running for 2 imports → banner in the list: *„Párování Mlýnské a Skalní ještě běží — výjimky přibudou.“* (progress text, polling) |
| Recoverable error | list error with retry; detail keeps the last loaded item |
| Version conflict on bulk | toast: *„2 výjimky mezitím změnila Lenka Marková. Vrátili jsme je; ostatních 36 je vyřešeno.“* [Zobrazit 2]; the two rows flash `danger-subtle` and stay selected |
| Period closed | read-only: decisions hidden; banner *„Období je uzavřené.“* |
| Unrecoverable | 404 |
| Offline | banner; decisions disabled with *„Bez připojení“*; selection still works |
| No permission | advisor sees only own book and items assigned to them; decision buttons appear only on assigned items; on the others the decision area reads *„O této výjimce rozhoduje manažer.“* |
| Success | resolved rows leave with FLIP (`dur-3`/`dur-4`); toast *„Hotovo: 38 výjimek do reklamace pro Lipovou. [Zpět]“* (6 s) |

**Keyboard (US-21)**

| Key | Action |
|---|---|
| `j` / `↓`, `k` / `↑` | next / previous exception (detail follows, no animation) |
| `x` / `Space` | toggle selection |
| `Shift+j/k`, `Shift+click` | extend selection |
| `Shift+x` | select the whole group |
| `e` | resolve (menu; digits `1–5` pick the resolution); with a selection, resolves all |
| `c` | add to claim list |
| `a` | assign (combobox of people) |
| `s` | snooze (date picker quick choices) |
| `r` | create the suggested rule for the focused group |
| `o` / `Enter` | open the policy / source line |
| `[` / `]` | previous / next group |
| `/` | search |
| `u` | undo the last action (while its toast is visible) |
| `?` | shortcut sheet |
| `Esc` | clear selection, then close the detail on narrow layouts |

Every key's effect is visible in the same frame (optimistic), the server
confirms in ≤ 350 ms p95 (architecture §11.1).

**Screen-reader announcements** (polite region): *„38 vybráno“*,
*„38 výjimek přesunuto do reklamace. Zbývá 209.“*, *„Pravidlo vytvořeno,
140 řádků spárováno.“* ([S25])

**Copy (en):** *Exceptions · 247 open · CZK 41,200 missing · Lipová — policy
number format changed · Create rule “strip prefix LP-” · Missing payments ·
Amount differs · Not in the book · Duplicate lines (Přístav) · Suggested matches
· Unexpected clawbacks · Why this is here · Add to claim list · Write off · Not
an issue · Assign · Snooze · No open exceptions.*

**Edge:** a client name of 80 chars (*„Společenství vlastníků jednotek domu
Dobrovského 1234/56, Olomouc“*) truncates in the list, wraps in the detail;
1,000+ selected → bulk actions disabled with the limit message; a group of
4,000 (a broken template) → virtualised, count `4 012`, header suggests
*„Možná je špatně šablona. [Otevřít import]“*; amount `−1 234 567,89 Kč`.

---

## 7. Book of business (Kmen) and policy detail

**Purpose:** find, compare and maintain policies; see renewal windows.
Prototype: [`prototypes/book.html`](prototypes/book.html) (saved view *Odeslat
výpověď do 30 dní*, 23 of 7,000, 22 rows visible at 1440 × 900).
**Primary action:** *Nová smlouva* (manager/advisor own); in a selection,
*Přiřadit poradci*.

**Hierarchy:** 1) the table filtered to the current question (saved views);
2) the result count; 3) the selected policy's detail; 4) bulk actions.

**Layout**

```
1440
┌ Kmen ── [Moje výpovědi ≤ 30 dní ▾]  [Hledat /]  Pojišťovna ▾ Poradce ▾ Produkt ▾ Stav ▾ Výpověď ▾   [Nová smlouva] ┐
│ 23 z 7 000 smluv · Výpověď ≤ 30 dní ✕ · Poradce: Tomáš Krejčí ✕            Kompaktní|Pohodlné  Sloupce ▸  ⤓ CSV │
│ ☐ Číslo smlouvy  Klient              Pojišťovna   Produkt          Poradce      Pojistné/rok  Výpověď do  Odeslat do│
│ ☐ LP-0012345     Kučerová Hana       LIP Lipová   Povinné ručení   T. Krejčí      4 812,00 Kč  14. 1. 2027  7. 1. 2027│
│ ☐ SK 1234567 01  Autodoprava Valenta SKA Skalní   Flotila · 42 voz T. Krejčí    386 400,00 Kč  21. 1. 2027 14. 1. 2027│
│ … 32 px rows, ≥ 20 visible at 900 px height (principle 3)                                                          │
│ footer: 23 smluv · pojistné celkem 1 024 312,00 Kč                                                                 │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
Row → side panel 480 px (desktop) with the policy detail; ⤢ opens it as a page (/book/[policyId]).
768: 6 key columns (číslo, klient, pojišťovna, pojistné, výpověď, ⋯); panel as a sheet.
375: cards (03 §9.5); "Filtry (2)" sheet; saved views as a select at the top.
```

**Policy detail** (panel or page): title *LP-0012345* (mono) + client name;
facts list (two columns of label/value: pojišťovna, produkt, poradce, stav,
počátek, pojistné období, pojistné/rok, frekvence, výpověď do, odeslat do);
legal rule citation ([03 §31](03-components.md#31-legal-rule-citation));
commission history (last 12 months: expected vs received per month as a small
table, shortfalls in danger text); open exceptions; notes; audit (*„Pojistné
změnila Petra Dvořáková 3. 12. 2026“*).

**Policy form** (create/edit, US-31): page on all widths (`max-w-form`),
sections *Smlouva · Klient · Pojistné a provize · Poradce*. Cross-field
validation messages:

| Rule | cs | en |
|---|---|---|
| number empty | Vyplňte číslo smlouvy, např. LP-0012345. | Enter the policy number, e.g. LP-0012345. |
| number pattern hint | Lipová používá 7 číslic (např. 0012345). Číslo vypadá jinak — zkontrolujte ho. (warning, not blocking) | Lipová uses 7 digits (e.g. 0012345). This one looks different — check it. |
| start > period start | Začátek pojištění musí být nejpozději v den začátku pojistného období. | The policy start must be on or before the period start. |
| period end ≤ start | Konec období musí být po jeho začátku. | The period must end after it starts. |
| premium ≤ 0 | Pojistné musí být větší než 0 Kč. | The premium must be more than CZK 0. |
| duplicate | Smlouva LP-0012345 u Lipové už v kmeni je. [Otevřít ji] | Policy LP-0012345 at Lipová is already in the book. [Open it] |

Notice deadline and send-by recompute live under the period fields with the
rule citation, so the user sees the consequence before saving.

*M9 review (2026-12-10, accepted):* the policy form uses native `<select>` and
`<input type="date">` (better pickers on phones, nothing styled inline under the
CSP). Native date fields show the **browser's** format, so each carries a
description with the Czech example (*„např. 12. 11. 2024“*). Policy detail is a
**page** (`/book/[policyId]`) with a back link on all widths; the 480 px side
panel is a later enhancement. A missing or foreign policy renders the 404 inside
the app shell with *„Smlouva nenalezena.“*

**States**

| State | Spec |
|---|---|
| First-run empty | *„Kmen je prázdný. Přidejte první smlouvu, nebo načtěte ukázkovou kancelář s 1 500 smlouvami.“* [Nová smlouva] [Načíst ukázku] (book CSV import, US-33, appears here if built) |
| No results | names the filters; *„Zkuste hledat podle jména klienta — hledání toleruje překlepy.“* |
| Loading | toolbar real, 12 skeleton rows with column widths |
| Partial | total count failed → *„— smluv“* with retry icon; rows render |
| Recoverable error | table body error; filters stay |
| Inline edit conflict | 03 §9.2 popover with *Ponechat jejich / Přepsat mým* |
| Unrecoverable | policy id of another org or another advisor → 404 *„Smlouva nenalezena.“* (US-02 demo step 1:35) |
| Offline | inline edit disabled; reads from loaded pages |
| No permission | advisor: own book only; *Přiřadit poradci* hidden; advisor field read-only |
| Success | saved row updates in place; toast *„Smlouva uložena.“*; bulk assign *„23 smluv přiřazeno Lence Markové. [Zpět]“* |

**Keyboard:** grid keys (03 §9.3); `n` new policy; `⌘S` save form; `e` edit
the focused cell.

**Edge:** 7,000 rows (virtualised); fleet with 80 vehicles (*Flotila · 80
vozidel*); premium `12 450 000,00 Kč`; client *Ořechová-Šťastná Žaneta*;
policy numbers 30 chars; ended policies in `text-fg-muted` with *Ukončena 3. 10.
2026 (výpověď klienta)*.

---

## 8. Clients (Klienti)

**Purpose:** find a client and see all their policies. **Primary action:**
*Nový klient*.

**Layout:** 1440 — table (Klient · Typ · IČO · Poradce · Smluv · Pojistné/rok ·
Nejbližší výpověď) + side panel with the client's policies; 768 — table with 4
columns; 375 — cards. Search is typo-tolerant (*„Dvorakova“* finds
*Dvořáková*) with a note *„Hledání toleruje překlepy a diakritiku.“*

**States:** first-run → *„Zatím žádní klienti. Klienti vznikají s první
smlouvou.“* [Nová smlouva]; no results → *„Nikdo jako ‚Dvořáček‘. Nejpodobnější:
Dvořáková Jitka, Dvořák Martin.“* (trigram suggestions); loading/partial/errors/
offline as §0; advisor sees own clients only; success: toast.

**Client form:** IČO validated with the mod-11 checksum: *„IČO 12345678 nemá
platný kontrolní součet.“*; e-mail and phone optional; companies vs people
toggle (segmented).

**Edge:** company names up to 160 chars; a person with 40 policies; clients
without policies (ended) in `fg-muted`.

*M9 review (2026-12-10, accepted):* client detail is a **page**
(`/clients/[clientId]`: name, kind · advisor, [Upravit klienta], the client's
policies as a list linking to each policy) instead of a side panel. Lists show
people surname first (*Kučerová Hana*) and sort by surname.

---

## 9. Periods and payouts (Období a výplaty)

### 9.1 Periods list

**Purpose:** see each month's status and close the open one. **Primary
action:** *Uzavřít listopad 2026* (only for the oldest open period).

1440 table: Období · Stav (*Otevřené / Uzavírá se… / Uzavřené*) · Výpisy
(11/11) · Spárováno (96,9 %) · Otevřené výjimky · Provize celkem · Výplaty
poradcům · Uzavřela · Datum. 375: cards per period.

*M9 review (2026-12-10):* the list's primary *Uzavřít listopad 2026* links to
the period page with the close dialog already open (`?close=1`), so the totals
behind it are visible; one press, not two. On phones the period page's payouts
are cards (advisor + *K výplatě* on the first line, *Provize · Storna · Úpravy*
muted below), never a table wider than the screen.

### 9.2 Period detail and close (US-40)

```
1440
┌ Listopad 2026 · otevřené ───────────────────────────────────────────── [Uzavřít období] ┐
│ Řádky 5 712 · spárováno 96,9 % · otevřené výjimky 0 · úpravy 2                           │
│ Provize celkem 1 984 214,00 Kč · storna −42 118,00 Kč · úpravy 1 500,00 Kč              │
│ ──────────────────────────────────────────────────────────────────────────────────────── │
│ Poradce            Podíl   Provize      Storna       Úpravy     K výplatě                 │
│ Tomáš Krejčí        60 %   612 400,00   −14 100,00   0,00       358 980,00 Kč      ›     │
│ Lenka Marková       60 %   …                                                              │
│ Kancelář (vlastní)  —      …                                                              │
│ Celkem                                                         486 214,00 Kč              │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

Close flow: [Uzavřít období] opens a confirmation dialog that restates totals
([01 §8](01-direction.md#8-voice-and-tone)). If open exceptions remain:
the button is enabled but the dialog shows *„Zbývá 3 otevřené výjimky
(1 240,00 Kč).“* with a radio choice *Nejdřív je vyřešit* (default, links to
the filtered inbox) / *Odepsat je a uzavřít*. The confirm button reads
*Uzavřít listopad 2026*. During close: *„Uzavírám… ukládám výplaty 4
poradců“*; done: the page becomes read-only, banner *„Uzavřeno 9. 12. 2026
v 16:40 · Petra Dvořáková · výplaty jsou neměnné.“* + [Exportovat výplaty
(CSV)].

**States**

| State | Spec |
|---|---|
| First-run empty | *„Období vznikne s prvním importovaným výpisem.“* [Importovat výpisy] |
| No results | n/a |
| Loading | figures + 5 skeleton rows |
| Partial | statements missing → *„Chybí výpis Mlýnské. Uzavřít lze i tak; chybějící provize se objeví v dalším období.“* |
| Recoverable error | close failed → dialog stays open with the error; nothing changed |
| Version conflict | *„Období mezitím změnil někdo jiný (nová úprava). Zkontrolujte součty a uzavřete znovu.“* with refreshed totals |
| Unrecoverable | 404 |
| Offline | close disabled |
| No permission | advisor → own payouts view (§9.3); periods list hidden |
| Success | snapshot view, export button, toast *„Listopad 2026 uzavřen. Výplaty uloženy.“* (no undo — final; the confirmation said so) |

**Adjustments** after close: *Vytvořit úpravu* in the next open period with
amount, advisor, reason (≥ 3 chars) and a reference to the snapshot:
*„Oprava výplaty za říjen 2026 — chybějící provize Vltavín.“*

### 9.3 Advisor payouts (US-41; manager per advisor, advisor own)

Phone-first for Tomáš:

```
375
┌──────────────────────┐
│ Výplaty              │
│ Listopad 2026        │
│ 38 412 Kč            │ text-2xl, "odhad" until closed
│ odhad · období otevř.│
│ ──────────────────── │
│ Říjen 2026      ›    │
│ 41 980 Kč · vyplaceno│
│ Září 2026       ›    │
│ 36 115 Kč            │
└──────────────────────┘
Month → lines behind the total: grouped by insurer, each line: policy, client, kind, amount; clawbacks with − sign.
```

Desktop: the same as a two-pane view (months left, lines right). States:
first-run *„Zatím žádná uzavřená období.“*; loading; error; offline (last
loaded); permission (advisor sees only own; another advisor's URL → 404).

---

## 10. Deadlines (Termíny) — hero screen for the phone

**Purpose:** no deadline passes unnoticed. **Primary action:** per row —
*Hotovo* (done); screen-level none.

**Kinds** (US-50): renewal notice window (notice deadline + send-by),
statement overdue, clawback expected, payout day.

**Hierarchy:** 1) overdue; 2) this week, day by day ([P6]); 3) next weeks;
4) later; snoozed and done in quiet sections at the bottom.

**Layout**

```
1440
┌ Termíny ──── [Vše | Moje]  Druh ▾  Poradce ▾  Hledat /                                   ┐
│ Po termínu (1)                                                                             │
│ ! Výpis Mlýnské za listopad měl přijít 8. 12.   MLY   Petra D.   [Hotovo] [Odložit] ⋯    │
│ Tento týden · 7.–13. 12.                                                                   │
│ Út 8. 12.  Výplata poradcům za listopad                        Petra D.  [Hotovo] …       │
│ Čt 10. 12. Odeslat výpověď: Kučerová Hana · LP-0012345                                     │
│            Výpověď musí dorazit do 17. 12. · Lipová · Povinné ručení    T. Krejčí  [Hotovo]│
│            § 2807 OZ ▸ (expands the legal citation inline)                                 │
│ Příští týden · 14.–20. 12.                                                                 │
│ …                                                                                          │
│ Později                                                                                    │
│ Odložené (2) ▸   Hotové tento měsíc (14) ▸                                                │
└────────────────────────────────────────────────────────────────────────────────────────────┘
768: same list, filters wrap; actions in a ⋯ menu except Hotovo.
375 (advisor, "Moje"):
┌──────────────────────┐
│ Termíny       Moje ▾ │
│ Tento týden · 7.–13. │ section header: text-sm semibold, sentence case
│ ┌──────────────────┐ │
│ │ Čt 10. 12.       │ │
│ │ Odeslat výpověď  │ │
│ │ Kučerová Hana    │ │ text-md
│ │ dorazit do 17. 12│ │
│ │ LIP · Povinné r. │ │
│ │ [Hotovo] [Odložit]│ │ 44 px buttons, no swipe (US-50)
│ └──────────────────┘ │
└──────────────────────┘
```

Row anatomy (prototype [`prototypes/deadlines.html`](prototypes/deadlines.html)):
date column (weekday + date, and the relative due under it — *zítra*, *za 2 dny*
— 112 px, `tabular-nums`) · kind icon + sentence (*Odeslat výpověď: Kučerová
Hana*) · one secondary line (*J782554 · Jiskra · Havarijní pojištění · výpověď
musí dorazit do 16. 12. · § 2807 OZ*) · ghost actions (*Hotovo*, *Odložit*, ⋯ =
přiřadit, poznámka, otevřít smlouvu). Rows are two lines (≈ 56 px); the legal
citation expands inline. Outlined buttons on every row were tried and rejected
as too boxy; on phones the cards keep one outlined *Hotovo* (44 px) next to
ghost *Odložit* and ⋯. Overdue rows: date in
`danger-text` + *„po termínu 2 dny“*. Due within 3 days: `warning-text`
*„za 2 dny“*.

**States**

| State | Spec |
|---|---|
| First-run empty | *„Termíny se počítají ze smluv v kmeni a z dnů, kdy pojišťovny posílají výpisy. Zatím tu nic není.“* [Přidat smlouvu] [Načíst ukázku] |
| Nothing this week | the *Tento týden* section shows *„Tento týden nic. Nejbližší: Po 14. 12. — výpověď Novotný Martin.“* |
| No results | names filters |
| Loading | 3 section headers + 6 skeleton rows |
| Partial | a deadline whose legal rule is missing for the date → *„Termín nelze spočítat: pro rok 2027 chybí pravidlo § 2807. Napište nám.“* (rare; data issue) |
| Recoverable error | list error with retry |
| Unrecoverable | 404 |
| Offline | read-only with last loaded list; *Hotovo* disabled with reason |
| No permission | advisor sees own book's and assigned items only; payout day is visible to everyone |
| Success | *Hotovo* → row moves to *Hotové* with FLIP (`dur-3`), toast *„Označeno jako hotové. [Zpět]“*; *Odložit* → quick choices (*Zítra, Za týden, Vlastní datum*) → row moves to *Odložené* with the date |

**Keyboard:** `j/k` move, `d` done, `s` snooze, `a` assign, `n` note, `Enter`
expand (legal citation, note), `m` toggles *Moje*.

**Copy (en):** *Deadlines · All | Mine · Overdue · This week · Next week ·
Later · Snoozed · Done this month · Send notice: Kučerová Hana · Notice must
arrive by 17 Dec · Done · Snooze · overdue by 2 days · in 2 days.*

**Edge:** 40 renewal windows in one week (January renewals) → section shows
all, with a count; a fleet policy with 80 vehicles is one deadline; a deadline
on a public holiday → send-by moves to the previous working day with the
reason in the citation (*„24. 12. je svátek“*).

---

## 11. Settings (Nastavení)

Left sub-navigation (desktop) / list of sections (phone). Each section a page
with `max-w-form` unless it is a table.

| Section | Content | Key states |
|---|---|---|
| Členové / Members | table: name, e-mail, role, advisor identity, last sign-in; *Pozvat* creates a link: dialog with role select (+ advisor for advisors) → the link shown once with [Kopírovat odkaz] and *„Odkaz platí 7 dní a jde použít jednou. Pošlete ho sami — Kmen e-maily neposílá.“* | last-owner guard: *„Organizace musí mít aspoň jednoho vlastníka.“*; revoke → *„Pozvánka zrušena.“*; demo: disabled with *„V ukázce nelze měnit členy.“* |
| Pojišťovny / Insurers | table: code, name, statement day, active; form with code (3–8 chars, unique) | duplicate code error |
| Provizní smlouvy / Agreements | per insurer × product: first-year %, renewal %, acquisition %, clawback method (with the statutory rule labelled *zákonné — § 50 ZDPZ*), effective from | effective-dated: *„Platí od 1. 7. 2026; předchozí sazba platila do 30. 6. 2026.“* |
| Pravidla / Rules | per insurer, ordered list of normalisation rules in plain words (*Odebrat předponu „LP-“*), reorder with buttons (no drag-only), disable, test field: type a raw number → see the key | rule test live: *„LP-0012345 → 12345“* |
| Šablony / Templates | mapping templates per insurer with version and last use | delete only unused |
| Profil / Profile | name, language (*Čeština / English*), theme (*Systém / Světlý / Tmavý*), density default, keyboard single-key shortcuts on/off, change password | demo: password change disabled with reason |
| Organizace / Organisation | name; danger zone: *Smazat organizaci…* (owner, typed confirmation of the org name) | demo: hidden |

States for all: loading skeleton per section; errors inline; offline disables
saves; permission: managers see all but Members (owner only); advisors see
Profil only.

**Sub-navigation.** Desktop (≥ 1280): a 192 px column of links. Below 1280 it
becomes a horizontal row above the page title (tablet included — a 192 px
column next to the 56 px rail leaves the members table about 450 px), each
link ≥ 44 px tall on touch. When the role sees a single section (advisors:
Profil), the sub-navigation is not rendered.

### 11.1 Members — rules added in the M1 review (2026-12-08)

- **Columns.** Name and e-mail share one cell (name `text-base`, e-mail
  `text-sm text-fg-muted` below it), so the table fits the tablet width:
  *Člen · Role · Poradce · Poslední přihlášení · (actions)*. *Poslední
  přihlášení* is deferred until session data can be read for the organisation;
  the column is omitted, not shown empty. The owner's own advisor identity
  reads *„vlastní kmen kanceláře“ / “house book”*, never the bare word
  *kancelář*.
- **Changing a role is never a single keystroke.** The role control opens a
  list and applies only an item chosen in it (no type-ahead commit on a closed
  trigger). Any change shows an inline status next to the control for 6 s:
  *„Role změněna na Manažer. [Zpět]“* / *“Role changed to Manager. [Undo]”*.
- **Making someone an owner asks first** (`alertdialog`, `max-w-dialog-sm`):
  title *„Přidat vlastníka?“* / *“Add an owner?”*; body *„Lenka Marková bude
  moct spravovat členy, smazat organizaci a odebrat i vás. Roli jí můžete
  později zase změnit.“* / *“Lenka Marková will be able to manage members,
  delete the organisation and remove you too. You can change the role back
  later.”*; buttons [Zrušit] [Udělat vlastníkem] (`primary`, not `danger` —
  nothing is lost).
- **Remove confirmation** never puts a name in the accusative slot of a verb
  (Czech names do not decline automatically): title *„Odebrat člena?“* /
  *“Remove member?”*; body *„Tomáš Krejčí ztratí přístup do organizace.
  Smlouvy, výplaty a záznamy, které v ní vznikly, zůstanou beze změny.“* /
  *“Tomáš Krejčí loses access to the organisation. Policies, payouts and
  records created there stay as they are.”*
- **Row actions** (*Odebrat*, *Odkaz pro obnovení hesla*) are `ghost` text in
  `text-fg-muted`; red appears only inside the confirmation (01 §1 *calm*).
- **Invite dialog.** Title *„Nová pozvánka“* / *“New invitation”* (no
  organisation name — it is in the switcher). Fields: Role (default
  **Poradce** — the most common and least privileged role), Poradce (existing
  identity or *Nový poradce…*), *Pro koho* (optional label, e.g. *„Lenka
  Marková“*, shown only to owners in the pending list), then [Zrušit] [Vytvořit
  odkaz]. Focus starts in the Role field. A missing advisor name says *„Zadejte
  jméno poradce, jak ho chcete vidět ve výplatách.“*
- **Link ready** (the link is shown once): title *„Odkaz je připravený“*; the
  URL in a read-only `font-mono text-sm` block that wraps (`break-all`), never
  a one-line input cut to *„http://localhos“*; **[Kopírovat odkaz] is the
  primary button** (full width on phones), *Hotovo* is `secondary`. After
  copying: the button reads *„Zkopírováno“* with `check` for 2 s and a polite
  announcement. If the clipboard is refused, the URL is selected and the line
  under it says *„Zkopírujte odkaz ručně (⌘C / Ctrl+C).“* Focus moves to
  [Kopírovat odkaz] when the link appears.
- **Pending invitations** use the members table's width and columns. Row:
  label or advisor name (*„Ondřej Svoboda“*, or *„Manažer bez označení“*) ·
  role · *„vytvořeno 8. 12. 2026, platí do 15. 12. 2026“* · [Zrušit pozvánku].
  The role is printed once. Revoking removes the row and leaves an inline line
  *„Pozvánka pro Ondřej Svoboda zrušena.“* for 6 s.
- **Password reset link** (MVP, no e-mails): row action *Odkaz pro obnovení
  hesla* on every other member → confirmation *„Vytvořit odkaz pro obnovení
  hesla?“* with body *„Odkaz platí 24 hodin a jde použít jednou. Dosavadní
  heslo přestane platit, až ho člen použije.“* → the same link-ready view as
  invitations. Copy, lifetime and session handling follow the architect's
  answer to the open security question; the sign-in sentence of §1 depends on
  this action existing.

### 11.2 Advisor splits (Podíly poradců) — written from the build in the M9 review

**Purpose:** set each advisor's share of the commission from a given month.
Owners and managers; advisors do not see the section.

- **Table** (`max-w-form` is not used — it is a table): *Poradce* (`font-medium`)
  · *Podíl teď* (right-aligned, `tabular-nums`, `40 %`) · *Historie* (muted,
  newest first: *„60 % od ledna 2026 · 55 % od července 2024“*). The house
  advisor (owner's own book) is not listed: the house keeps the remainder.
  Phone: cards (name + current share on one line, history below).
- **Form *Nový podíl*** under the table: *Poradce* (select), *Podíl (%)*
  (0–100, up to two decimals, `inputmode="decimal"`), *Platí od* — a select of
  months from the oldest **open** period onward (*listopad 2026, prosinec
  2026, …*), not a native month input; description *„Nejdřív od listopadu 2026
  — starší období jsou uzavřená.“* [Uložit podíl] (`primary`).
- **Copy:** months after *od* are genitive (*od ledna 2019*, *od listopadu
  2026*), 02 §10 *date in sentence*. Success inline under the form, with the
  name in the nominative so no declension of names is needed: *„Uloženo: Jana
  Horáková · 45 % od prosince 2026.“*
- **States:** empty (no advisors) *„Zatím žádní poradci. Vzniknou s pozvánkou
  poradce.“* [Pozvat]; demo: form disabled with *„V ukázce nelze měnit podíly.“*;
  a share for a closed month is refused with the description's sentence as the
  error; offline disables *Uložit*.

---

## 12. System pages

| Page | Copy (cs) | Copy (en) | Action |
|---|---|---|---|
| 404 (also foreign objects) | **Stránka nenalezena.** Odkaz je špatně, nebo k této části nemáte přístup. | **Page not found.** The link is wrong, or you don't have access to this part. | [Přejít na přehled] as a `secondary` button. Layout: the standalone layout of §1 (wordmark *Kmen* top left, content column at the same left edge), not a centred block without the wordmark |
| 500 | **Něco se pokazilo na naší straně.** Zkuste stránku obnovit. Pokud to přetrvává, pošlete nám kód chyby. `K-7F3A21` | **Something broke on our side.** Try reloading. If it keeps happening, send us the error code. | [Obnovit] |
| Database over limit (Neon `53000`) | **Ukázka je pro tento měsíc vyčerpaná.** Bezplatná databáze dosáhla měsíčního limitu; znovu poběží 1. 1. 2027. | **The demo is out of capacity this month.** The free database hit its monthly limit; it runs again on 1 Jan 2027. | link to the README |
| Maintenance / demo reset (01:30 UTC) | **Ukázka se obnovuje.** Za pár minut bude zpátky s čerstvými daty. | **The demo is resetting.** It will be back in a few minutes with fresh data. | auto-retry every 30 s |

---

## 13. Handoff checklist (design)

- [x] Every token and rule traces to a principle or a cited source (02, 00).
- [x] Contrast verified by script for light and dark (02 §2.5, 126 checks).
- [x] Every screen has every state, at three widths (§1–12).
- [x] Touch targets ≥ 44 px on touch layouts, ≥ 24 px minimum everywhere (02 §5).
- [x] Visible `:focus-visible` styles; reduced-motion variants (02 §5, §8).
- [x] Real copy everywhere in cs and en; Czech diacritics verified in IBM Plex (00 §4).
- [x] No hard-ban pattern in prototypes — checked on the screenshots (see
      `screenshots/` and the critique log in `prototypes/README.md`).
- [x] Final screenshots in `docs/design/screenshots/`.
