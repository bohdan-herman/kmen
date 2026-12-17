# Kmen — components and patterns

> Stage: DESIGN · 2026-12-08. Tokens: [02-design-system.md](02-design-system.md).
> Sources: [00-research.md](00-research.md). Primitives: **React Aria
> Components** (RAC) styled with tokens only; grids: **TanStack Table v9 +
> TanStack Virtual** — see [ADR 0014](../adr/0014-data-grid-and-ui-primitives.md).
> shadcn/ui is not used.

Every component below specifies anatomy, variants, sizes, states, keyboard,
accessibility and the mobile variant. "Touch" means phones and coarse-pointer
tablets: controls grow to 44 px (`--k-control-lg`) ([S10], [S11]).

Shared state vocabulary (styling hooks are RAC data attributes):

| State | Visual | Hook |
|---|---|---|
| default | as specified | — |
| hover | `bg-hover` overlay or `-hover` token, `dur-1` | `data-hovered` |
| focus-visible | 2 px `focus` outline, 2 px offset (inset in lists) | `data-focus-visible` |
| active / pressed | `bg-pressed`; buttons `scale(0.98)` on pointer only | `data-pressed` |
| selected | `bg-selected`, 2 px `accent` bar on the leading edge | `data-selected` |
| disabled | `text-fg-disabled`, no hover, `cursor: not-allowed`; still focusable when it carries an explanation tooltip | `data-disabled` |
| loading | spinner replaces the leading icon; label stays; width does not change | `aria-busy` |
| invalid | `border-danger-text` (2 px inner edge), message below with `circle-alert` | `data-invalid` |

---

## 1. Button

**Anatomy:** container · optional leading icon (16) · label · optional
trailing `kbd` hint (desktop only) · optional count.

| Variant | Look | Use |
|---|---|---|
| `primary` | `bg-accent text-on-accent`, hover `bg-accent-hover` | the one primary action of a view (*Importovat 11 výpisů*) |
| `secondary` | `bg-raised border border-control text-fg`, hover `bg-hover` overlay | other actions |
| `ghost` | transparent, `text-fg-muted`, hover `bg-hover text-fg` | toolbar actions, row actions, "Zrušit" in dialogs |
| `danger` | `bg-danger-solid text-on-danger` | destructive confirmation inside a dialog only (*Odepsat 3 výjimky*) |
| `danger-ghost` | transparent, `text-danger-text`, hover `bg-danger-subtle` | the entry point to a destructive flow (*Smazat organizaci…*) |
| `link` | `text-accent-text` underline on hover, no padding | inline actions in sentences (*Zobrazit pravidlo*) |

| Size | Height | Padding | Text | Icon |
|---|---|---|---|---|
| `sm` | 28 px (hit area 32) | 8 px | `text-sm` 500 | 16 |
| `md` (default) | 32 px | 12 px | `text-base` 500 | 16 |
| `lg` / touch | 44 px | 16 px | `text-md` 500 | 20 |

Radius `rounded-md`. Gap icon ↔ label 6 px.

**Icon-only buttons** (password toggle, dialog close, toolbar icons) are a size
of their own, not a text button with overridden padding: square
`size-(--k-control-sm|md)`, `px-0`, the icon `shrink-0` at 16 px (20 px on
touch). Overriding `px-3` with `px-0` in the same class list is order-dependent
in Tailwind 4 and squeezed the icon to 8 px in the M1 build.

**States:** default · hover · focus-visible · pressed (`scale(0.98)`, pointer
only) · disabled (only when the reason is shown next to it or in a tooltip — e.g.
*"Nejdřív vyřešte 3 výjimky"*) · loading (spinner replaces the icon, label
unchanged, `aria-busy="true"`, button stays the same width; the second click is
ignored, not disabled — [S14]) · success (no separate state; the result appears
where it happened).

**Keyboard:** `Enter`/`Space` activate. A trailing `kbd` hint shows the shortcut
(`⌘↵`, `E`) on desktop when the action has one.

**A11y:** RAC `Button`; icon-only buttons need `aria-label` and a tooltip;
`aria-keyshortcuts` when a shortcut exists.

**Mobile:** `lg` size; primary actions in sheets are full-width at the bottom,
above the safe area; never more than two buttons side by side.

## 2. Text field (with validation)

**Anatomy:** label (`text-sm font-medium text-fg`) · optional "volitelné /
optional" marker (`text-fg-subtle`) · field (`bg-raised border-control
rounded-md`, 32 px, `text-base`) · optional leading icon / trailing unit (`Kč`)
· description (`text-sm text-fg-muted`) · error message (`text-sm
text-danger-text` with 12 px `circle-alert`).

**Variants:** text · email · password (show/hide toggle) · search (leading
`search`, `Esc` clears, `/` focuses) · multiline (`textarea`, 3–8 rows,
autosize) · with prefix/suffix (unit `Kč`, `%`).

**States:** default · hover (border `fg-subtle`) · focus (focus ring; border
stays) · filled · disabled · read-only (no border, `bg-sunken`, text selectable)
· invalid · validating (16 px spinner inside the trailing slot, e.g. checking
policy-number uniqueness).

**Validation timing** ([S14], [S21]): validate on blur after the first edit and
on submit; re-validate on every keystroke once a field is invalid, so the error
disappears as soon as it is fixed. Never block typing. On submit, focus the
first invalid field and show a summary above the form when there are more than
three errors ("Opravte 4 pole: …" with links). Server field errors map to the
same slots. Input is always preserved.

**Messages** say what is wrong and how to fix it:
*„Číslo smlouvy u Lipové má 7 číslic, např. 0012345.“ / “Lipová policy numbers
have 7 digits, e.g. 0012345.”*

**A11y:** RAC `TextField` (`Label`, `Input`, `Text slot="description"`,
`FieldError`) → `aria-describedby`, `aria-invalid`; required fields marked with
text, not only `*`; `autocomplete` attributes on auth forms.

**Mobile:** height 44 px, **`text-md` (16 px) to prevent iOS zoom** ([S14]);
correct `inputmode` (`decimal` for money, `numeric` for IČO, `email`); the
field scrolls above the on-screen keyboard (`scrollIntoView({ block: 'center' })`
on focus inside sheets).

## 3. Money and number field

RAC `NumberField` with the UI locale (`cs-CZ` / `en-GB`) and
`formatOptions: { style: 'currency', currency: 'CZK' }` or
`{ minimumFractionDigits: 2 }` ([S26]).

- Accepts Czech input as typed: `1234,5`, `1 234,50`, `1234.50` (dot accepted
  as a decimal separator in cs), and formats on blur to `1 234,50`.
- Unit `Kč` is a static suffix, not part of the value.
- Rates (`%`) accept two decimals, stored as basis points.
- Increment/decrement steppers are **hidden** (money is typed, not nudged);
  arrow keys still step by 1 (rates 0,25 %).
- Invalid characters are not inserted; pasted text with spaces/NBSP is cleaned.
- Mobile: `inputmode="decimal"`, 16 px.

## 4. Select and combobox

| Pattern | RAC | Use |
|---|---|---|
| Select | `Select` + `Popover` + `ListBox` | ≤ 12 fixed options (product line, payment frequency, resolution) |
| Combobox | `ComboBox` | insurer (11), advisor (5–50), with typing to filter; Czech-aware matching that ignores diacritics (*dvor* finds *Dvořáková*) |
| Async combobox | `ComboBox` with `useAsyncList` | client and policy search (manual match) — 200 ms debounce, trigram results from the server, "Hledám…" row while loading |
| Multi-select filter | `DialogTrigger` + `Popover` + `ListBox selectionMode="multiple"` | table filters (insurers, advisors, kinds) |

**Anatomy:** trigger like a text field with `chevrons-up-down`; list in a
`bg-raised shadow-popover rounded-lg` popover with 4 px padding, items 32 px
(`rounded-sm` 6 px inner per nesting rule), selected item with `check`; sections
with `text-xs text-fg-subtle` headers; empty row *„Nic nenalezeno pro ‚xyz‘.“*.

**States:** closed · open · item hover/focused (`bg-hover`) · selected ·
disabled item (with reason) · loading (async) · empty · error (async failed:
*„Hledání selhalo. Zkusit znovu“* row).

**Keyboard:** arrows move, `Enter` selects, `Esc` closes and restores, typing
filters (combobox) or type-ahead (select), `Home/End`. A select whose change
**applies immediately** (member role, anything that writes on change) must not
commit on type-ahead while it is closed — in React Aria a closed `Select`
selects on a typed letter, so such controls use `MenuTrigger` + `Menu` with
`selectionMode="single"` (opening is required) or stage the value until
confirmed. Found in the M1 review: one `v` on a focused role select made a
member an owner.

**Focus:** the trigger shows the global `:focus-visible` ring (02 §5). Do not
pair `outline-none` with `data-focus-visible:outline-2`: in Tailwind 4
`outline-none` sets `--tw-outline-style: none`, which `outline-2` inherits, so
the ring never appears.

**A11y:** RAC handles `role=combobox`/`listbox`, `aria-activedescendant`,
announcements of result counts.

**Mobile:** popover becomes a **bottom sheet** with the search field pinned at
the top and 48 px items; the sheet's height follows the keyboard (`100dvh`).

## 5. Checkbox

16 px box, `rounded-sm`, `border-control`; checked → `bg-accent` with a white
(dark-theme: `on-accent`) `check` at 12 px; indeterminate → `minus`. Hit area
padded to 24 px in tables and 44 px on touch. Label to the right, `text-base`.

States: unchecked · hover · focus-visible · checked · indeterminate (header
"select all" when some rows are selected) · disabled · invalid (consent
checkbox on sign-up).

Keyboard: `Space` toggles. In grids, `Space` on a focused row toggles its
selection; `Shift+click` selects a range (APG [S9]).

## 6. Switch

For settings that take effect immediately (*„Zobrazovat odložené“*, AI mapping
suggestion on/off). Track 32 × 18 px `rounded-full`, off = `border-control` on
`bg-fill`, on = `bg-accent`; thumb 14 px, moves with `translateX` at `dur-1`.
Label left of the switch on desktop rows, the whole row is the target on touch
(48 px). Never used inside forms that have a Save button (use a checkbox).
RAC `Switch`, `role="switch"`, `Space` toggles.

## 7. Segmented control and radio group

Segmented (RAC `ToggleButtonGroup`, single selection) for 2–4 view modes:
density *Kompaktní / Pohodlné*, deadlines *Vše / Moje*, theme *Systém / Světlý
/ Tmavý*. 28 px (`sm`) / 32 px; selected segment `bg-raised` with
`shadow-popover`-ring only (no shadow layers) inside a `bg-fill` track; arrow
keys move selection. Radio group (RAC `RadioGroup`) for choices with
descriptions, e.g. close-period options *„Odepsat zbývající výjimky“*.

## 8. Date picker

RAC `DatePicker` with `@internationalized/date` and the UI locale ([S26]):
segments `8. 12. 2026` in cs, Monday as the first day of the week, Czech month
names; calendar in a popover (desktop) or bottom sheet (phone). Quick choices
for snooze: *Zítra · Za týden · 1. den příštího období · Vlastní datum*.
Typing into segments works with the keyboard (`↑/↓` change the focused
segment). Invalid ranges (start ≥ end) are explained under the field.
Phone: native `<input type="date">` is **not** used (inconsistent Czech
formatting); the RAC picker in a sheet with 44 px day cells.

## 9. Data table (grid)

Used by: book (7,000 policies), statement lines (≈ 5,700/month, 70k/year),
clients, payouts, period lines, import preview, members.

### 9.1 Anatomy

```
┌ toolbar (32 px): view ▾ · search · filters (active ones as removable tokens) · density · columns ▸ · export ┐
├ header row (32 px, bg-sunken, sticky top) ─────────────────────────────────────────────────────────────────┤
│ ☐ │ Číslo smlouvy ▲ │ Klient            │ Pojišťovna │ Produkt   │ Poradce   │  Pojistné/rok │ Výpověď do │ ⋯ │
├───┼─────────────────┼───────────────────┼────────────┼───────────┼───────────┼───────────────┼────────────┼───┤
│ ☐ │ LP-0012345      │ Dvořáková Petra   │ LIP Lipová │ Povinné r.│ T. Krejčí │   4 812,00 Kč │ 14. 1. 2027│ ⋯ │  32 px rows
│   (sticky left: checkbox + identifier, 1 px line-strong edge when scrolled)                                │
├ footer (sticky bottom, optional): „7 000 smluv · vybráno 0“ · totals of numeric columns for the filter ────┤
└ bulk bar floats above the footer when selection > 0                                                       ┘
```

- **First column = identifier** (policy number in mono, or line number), frozen
  with the checkbox column; header frozen ([S22], [P9]). A 1 px `line-strong`
  edge appears on the frozen column only when the table is scrolled sideways.
- Rows: 32 px compact / 40 px comfortable (§02 4.3); separators `border-line`;
  **no zebra** (row hover + rules suffice; zebra fights selection colour).
- Cells: text left, numbers and dates right with `tabular-nums`, status as a
  word with glyph, insurer as code + name, people as name (avatar only in
  assignee columns).
- Column header: `text-xs font-medium text-fg-subtle`; sortable headers are
  buttons with a 12 px `arrow-up`/`arrow-down` in `accent-text` when active;
  right-aligned numeric headers.
- Row actions: a 28 px `ellipsis` ghost button in the last column, visible on
  row hover/focus on desktop and always on touch; the same actions in the
  row's context menu (right-click / `Shift+F10`) and in the detail panel.
  Never hide the only path to an action behind hover ([S22]).

### 9.2 Behaviour

| Feature | Spec |
|---|---|
| Sort | server-side; click header toggles asc → desc → none; `Shift+click` adds a secondary sort; state in the URL ([S14]) |
| Filter | server-side; filters live in the toolbar; each active filter is a removable token (`Pojišťovna: LIP, VLT ✕`); "Zrušit filtry" when any is active; result count updates in ≤ 300 ms (US-30) with the previous rows dimmed to 60 % while fetching (no spinner < 300 ms) |
| Search | 200 ms debounce, minimum 2 characters, diacritics-insensitive; `/` focuses it |
| Selection | checkbox column; `Space` on a focused row; `Shift+click`/`Shift+Space` range; header checkbox selects the loaded rows and offers *„Vybrat všech 7 000 odpovídajících“* (server-side select-all by filter, max 1,000 for bulk mutations — the bar says so) |
| Bulk bar | appears when ≥ 1 row is selected (§19) |
| Density | segmented *Kompaktní / Pohodlné*, saved per user × screen |
| Columns | column chooser popover: checkboxes + drag handles with **Move up/down buttons** as the non-drag alternative ([S8] 2.5.7); resizing by dragging the header edge, or `Alt+←/→` on a focused header; reset to default |
| Saved views | dropdown left of the search: *„Moje výpovědi ≤ 30 dní“*; save current state (filters, sort, columns, density) as private or shared; views are URLs |
| Virtualisation | TanStack Virtual; ≤ 60 rows in the DOM; overscan 10; fixed row height per density (no measuring) |
| Infinite loading | keyset pages of 100; the next page loads when the last 20 rows enter the viewport; a 32 px loader row *„Načítám dalších 100…“*; error row *„Další řádky se nepodařilo načíst. Zkusit znovu“* |
| Total count | separate query; shown as `7 000 smluv` (cached 30 s); while unknown: `—` not 0 |
| Inline edit | premium and advisor cells (book): `Enter`/`F2` or double-click opens an in-cell field; `Enter` saves optimistically, `Esc` cancels, `Tab` saves and moves right. Saved cell flashes nothing; on **version conflict** the cell shows the other user's value with a popover: *„Mezitím změnila Petra Dvořáková na 5 120,00 Kč (před 2 min). [Ponechat jejich] [Přepsat mým 4 812,00 Kč]“* |
| Copy | `Ctrl/Cmd+C` on selected rows copies TSV with Czech number formatting (pastes into Excel correctly) |
| Empty | in-table empty state (§20) below the header — header stays so the user sees the filter context |
| Loading | skeleton rows matching column widths (§21), 12 rows |
| Error | inline error state replacing the body (§22), header and toolbar stay |

### 9.3 Keyboard (APG grid [S9])

One tab stop for the grid. `↑/↓/←/→` move the focused cell; `Home/End` row
start/end; `Ctrl+Home/End` first/last cell; `PageUp/PageDown` ± visible rows;
`Space` toggles row selection; `Shift+Space` extends; `Ctrl/Cmd+A` selects
loaded rows; `Enter` opens the row (detail panel) or edits an editable cell;
`F2` edits; `Esc` leaves edit / clears selection; `Shift+F10` opens the row
menu. No animation on any of these.

### 9.4 Accessibility

`role="grid"` with `aria-rowcount` (total, e.g. 7000), `aria-colcount`,
`aria-rowindex` on each rendered row, `aria-selected` on rows,
`aria-sort` on the sorted header, `aria-multiselectable="true"`, a caption via
`aria-labelledby` (page title + active view). The import preview, which has no
interactive cells, is a plain `<table>` ([S9]: grid only when cells are
interactive).

### 9.5 Mobile (< 768 px)

Tables become **lists of cards** (one per row), not horizontally scrolled
grids — except the statement-lines and import-preview tables, which keep a
horizontally scrollable table with the identifier column frozen (data that only
makes sense in columns).

```
┌──────────────────────────────────────┐
│ LP-0012345                 4 812 Kč  │  mono id · amount right
│ Dvořáková Petra                      │  client 16 px
│ Lipová · Povinné ručení              │  text-sm muted
│ Výpověď do 14. 1. · za 37 dní     ›  │  deadline, chevron = opens detail
└──────────────────────────────────────┘  ≥ 72 px, whole card is the target
```

Filters move into a "Filtry (2)" button that opens a sheet; sort is a select in
that sheet; selection is entered by long-press or a "Vybrat" button (then
checkboxes appear on the left).

## 10. List (inbox list and simple lists)

The inbox list is RAC `GridList` (`selectionMode="multiple"`,
`selectionBehavior="toggle"`) inside a `Virtualizer` with a fixed 56 px row
([S26]). Simple lists (members, rules, templates) are `GridList` without
virtualisation or a plain `<ul>` when rows have no actions.

**Inbox row anatomy (56 px).** Inside a group the cause is the group's title,
so a row carries only what differs between items — repeating *„Nepřišla platba
za listopad“* on every row was tried in the first prototype iteration and
rejected as noise:

```
☐  Novotný Martin                                         318,40 Kč
   VL/2023/004512 · Domácnost                          VLT · LM · 2 h
```

checkbox · line 1: client name (`text-base text-fg`, truncates) · amount right
(`tabular-nums`, `text-fg` — the shortfall colour belongs to the group total and
the detail, not to every row) · line 2: policy number (mono) · product in
`text-sm text-fg-muted` · right: insurer code (mono), advisor initials, age in
`text-xs text-fg-subtle`. Kind icons sit in the group header, not on rows. In
an ungrouped view (sort by amount or age) line 1 becomes the cause sentence and
the kind icon returns.

States: default · hover · focused (inset focus ring) · **active** (the one
shown in the detail pane: `bg-canvas` — lighter than the `bg-sunken` list — plus
a 2 px accent bar and `font-medium` name) · checked (`bg-selected`; checked +
active keeps the bar) · resolved-pending (optimistic: 50 % opacity for `dur-3`,
then removed with FLIP) · rolled back (flash `danger-subtle` once) · snoozed
(moves to a "Odložené" section, `fg-subtle`). Tints apply from `md` up; phones
have no detail pane and enter selection mode explicitly.

Each expanded group renders its first 9 rows and a *„Zobrazit všech 37 · dalších
28“* row, so every group header stays reachable without scrolling past
hundreds of rows; expanding loads the rest into the virtualised list.

Group header (sticky within the list, 40 px, `bg-sunken`): chevron · kind icon
· group name with cause (*„Lipová — změnil se formát čísla smlouvy“*) · count
(counter animates) · the group's money at stake right-aligned where it exists
(*chybí 41 200 Kč* in `danger-text`). A suggested rule adds a second line:
`list-checks` icon + *„Odebrat předponu LP- → spáruje všech 140“* + secondary
button *Vytvořit pravidlo* `R`.

Keyboard: see inbox screen ([04 §6](04-screens.md#6-exceptions-inbox-výjimky--hero-screen)). `j/k`
are aliases of `↓/↑`; `x` = `Space`.

## 11. Tabs

RAC `Tabs`; underline style: `text-base font-medium`, inactive `text-fg-muted`,
active `text-fg` with a 2 px `accent` underline; 40 px tall; arrow keys move,
automatic activation for local panels, manual (`Enter`) when a panel loads data.
No animated indicator slide (tabs are switched by keyboard often [S16]).
Counts in tabs use `text-fg-subtle tabular-nums` (*Otevřené 247*).
Phone: horizontally scrollable with the active tab scrolled into view; ≥ 44 px.

## 12. Dialog and bottom sheet

**Dialog (desktop/tablet):** RAC `Modal` + `Dialog`; `bg-raised rounded-lg
shadow-dialog`, widths `dialog-sm/md/lg`; header (title `text-lg font-semibold`,
optional description, close `x` ghost button), body (24 px padding, scrolls
internally), footer (secondary left of primary, right-aligned; destructive
confirmation uses `danger`). Scrim `bg-scrim`. Enter: fade + `translateY(8px)`
`dur-3 ease-enter`; exit `dur-2 ease-exit`.

**Bottom sheet (phone):** the same dialog renders as a sheet: full width,
`rounded-t-lg`, max height 92dvh, a 36 × 4 px grab handle (decorative + drag),
title row with a **Close button** (drag is never the only way, [S8] 2.5.7),
sticky footer above `safe-area-inset-bottom`. Enter `translateY(100%) → 0`
`dur-3 ease-enter`; dragging down > 30 % or fast flick dismisses, otherwise
settles with `ease-spring` `dur-spring`. Reduced motion: fade only.

**Rules:** focus moves to the first field (or the dialog title for
confirmations), is trapped, and returns to the trigger; `Esc` closes unless
there are unsaved changes (then *„Zahodit změny?“* inline, not a second modal);
no dialogs on top of dialogs; forms longer than one screen are pages, not
dialogs.

**Confirmation copy** restates the consequence with numbers (see
[01 §8](01-direction.md#8-voice-and-tone)); the confirm button repeats the verb
(*Uzavřít období*, never *OK*).

## 13. Menu and popover

RAC `MenuTrigger` + `Menu`: `bg-raised shadow-popover rounded-lg p-1`, items
32 px (`rounded-sm`), icon 16 + label + `kbd` hint right; destructive items in
`danger-text` at the bottom after a separator; submenus open on `→`. Context
menus use the same menu at the pointer. Enter: fade + scale from the trigger
side, `dur-2`; exit 100 ms. A menu opens once per action, so the short fade
stays; the **command palette**, opened many times an hour, does not animate
(§17). Phone: menus become action sheets (48 px items).

## 14. Toast

**Anatomy:** `bg-raised shadow-bar rounded-lg`, 360 px wide (phone: full width
minus 16 px), icon (status), message (`text-base`, ≤ 2 lines), optional action
(*Zpět / Undo*, *Zobrazit*), close `x`.

**Behaviour:** bottom-right on desktop, bottom-center above the tab bar on
phones; max 3 visible, newest at the bottom; timeout **6 s** for success with
undo, 5 s plain, **errors persist** until closed; timers pause on hover and
focus ([S26]); `F6` reaches the toast region. Never the only record of an
outcome — the changed rows or the audit list show it too ([S25]).

**A11y:** text starts with its type for non-visual users ("Hotovo: …",
"Chyba: …") ([S25]); success → polite live region; errors → `role="alert"`;
focus is never moved to a toast.

**Implementation:** RAC `UNSTABLE_ToastRegion`/`ToastQueue` behind our own
`toast()` wrapper so an API change touches one file (ADR 0014).

## 15. Tooltip

`bg-fg text-canvas text-xs rounded-md px-2 py-1`, max 280 px, no shadow; opens
after **500 ms** hover or immediately on keyboard focus; once one is open,
neighbours open instantly ([S16]); `Esc` closes. Used for: icon-button labels,
truncated text, the absolute date behind relative dates, disabled-button
reasons. Never contains interactive content (use a popover). Phone: no hover —
the same information is reachable by long-press (dates) or is printed inline.

## 16. Banner

Full-width strip below the top bar, 36 px, `text-sm`, icon + message + one
action, dismiss where allowed:

| Banner | Colour | Copy (cs) |
|---|---|---|
| Demo | `info-subtle` / `info-text` | Sdílená ukázka — data se každou noc obnoví. [Vlastní ukázka na 7 dní] |
| Sandbox | `info-subtle` | Vaše ukázková kancelář se smaže 15. 12. 2026. |
| Offline | `warning-subtle` | Jste offline. Změny teď nejde uložit; až se připojení obnoví, půjde to znovu. · en: You're offline. Changes can't be saved until you reconnect. (Mutations are disabled offline — 04 §0 — so the banner must not promise queued sending; the import's chunk upload, which does pause and resume, has its own message.) |
| Period closed | `bg-sunken` / `fg-muted` | Období říjen 2026 je uzavřené. Opravy zadávejte jako úpravu v listopadu. [Vytvořit úpravu] |
| Neon cold start (> 2 s) | none — a skeleton with *„Probouzím databázi…“* after 2 s | — |

## 17. Command palette

`⌘K` / `Ctrl+K` (and the search icon on phones). RAC `Autocomplete`/`ComboBox`
in a `Modal` at 20 % from the top, `max-w-dialog-md`, input 44 px `text-md`,
results grouped: **Akce** (*Importovat výpisy, Uzavřít období, Přepnout na
tmavý režim*), **Přejít** (screens), **Smlouvy** (policy number search),
**Klienti** (name search, diacritics-insensitive). Each result shows its
shortcut. No open/close animation and no result animation ([S15]). Empty: *„Nic
pro ‚xyz‘. Zkuste číslo smlouvy nebo jméno klienta.“* Results stream in by group
as they arrive (actions instantly, server results after ≤ 300 ms).
Phone: full-screen sheet with the keyboard up.

## 18. Keyboard shortcut help and `kbd`

`kbd`: `font-mono text-xs` in a `border-line rounded-sm px-1` box, `bg-sunken`.
`?` opens a sheet listing all shortcuts of the current screen and the global
ones, in two columns, searchable. Shortcuts never fire while typing in a field,
and single-letter shortcuts can be turned off in settings (WCAG 2.1.4).

## 19. Bulk-action bar

Floats at the bottom center of the list/table, `bg-raised shadow-bar
rounded-lg`, 48 px (desktop) / full-width 56 px + safe area (phone).

```
 ✕  38 vybráno · 41 200,00 Kč   │  Vyřešit ▾ (E)   Přiřadit (A)   Odložit (S)   Do reklamace   ⋯
```

- Shows the count and, where meaningful, the sum of the selection
  (tabular-nums, counter animates).
- Primary bulk action is the first button; ≤ 4 visible, rest in `⋯`.
- Over 1,000 selected: actions disabled with *„Najednou lze upravit nejvýš 1 000
  položek.“*
- Enter `dur-3` rise; leaves when selection clears. `Esc` clears selection.
- Live region announces *„38 vybráno“* (debounced 500 ms).

## 20. Empty state

Never "No data" ([S20], hard ban 12). Three kinds:

| Kind | Anatomy | Example |
|---|---|---|
| **First run** (nothing exists yet) | 20 px icon in `fg-subtle`, title `text-md font-semibold`, one sentence on what this area does (≤ 65ch), primary + secondary action, optional link to the demo | Statements: *„Zatím tu nejsou žádné výpisy.“* + [Nahrát výpis] [Načíst ukázkovou kancelář] |
| **No results** (filters/search) | one line in place of rows: *„Žádná smlouva neodpovídá filtrům Pojišťovna: LIP a Výpověď ≤ 30 dní.“* + [Zrušit filtry] | book |
| **Done** (work finished) | quiet confirmation + next step | inbox zero → *„Další krok: uzavřít období“* |

Left-aligned within its region on desktop (it is part of the page, not a
poster); centred on phones. No illustrations.

## 21. Skeleton

Blocks of `bg-fill rounded-sm` matching the final layout exactly (same row
heights, column widths, text line heights) so nothing shifts on load (CLS ≤
0.05, [S14]). Appears after 300 ms (`animate-appear-delayed`), pulses
(`animate-skeleton`), static with reduced motion. One polite announcement per
region (*„Načítám smlouvy“*), not per block ([S24]). Tables show 12 skeleton
rows; detail panes show label/value pairs; numbers show a 64 px block
right-aligned.

## 22. Error state

| Scope | Look | Copy pattern |
|---|---|---|
| Field | under the field, `danger-text` | what is wrong + valid example |
| Form | summary above the form (`danger-subtle` block, links to fields) | *„Opravte 2 pole, aby šla smlouva uložit.“* |
| Section (recoverable) | replaces the section body; icon `circle-alert` in `danger-text`, title, one sentence, [Zkusit znovu]; keeps toolbar and filters | *„Smlouvy se nepodařilo načíst. Server neodpověděl do 10 s. [Zkusit znovu]“* |
| Page (unrecoverable) | full content area; title, cause, what to do, error code in `text-xs font-mono text-fg-subtle` for support | *„Tuto stránku nelze zobrazit. Organizace neexistuje, nebo k ní nemáte přístup.“* (404 for non-members — never confirms existence) |
| Offline | banner (§16) + disabled mutations with tooltip *„Bez připojení“* | |
| Permission | page-level, neutral (not red) | *„Tuto část vidí jen manažeři. Požádejte vlastníka organizace o změnu role.“* |
| Optimistic failure | toast + row rollback flash | see §01 voice |

## 23. Avatar

Initials only (no photos in the MVP): 20 px in lists, 24 px in menus, 32 px in
the member list; `rounded-full`, `bg-fill text-fg-muted text-xs font-medium`;
initials from first + last name (*PD*, *TK*). Tooltip / accessible name = full
name. Unassigned = dashed `border-control` circle with `user` icon at 12 px.
No colour per person.

## 24. Badge (restricted)

Badges are rare by rule (hard ban 8). Allowed:

1. **Count pill** in navigation and tabs: `rounded-full bg-fill text-fg-muted
   text-xs tabular-nums px-1.5` (*247*); the inbox count uses `text-fg` when > 0.
2. **"Demo" marker** next to the org name: `rounded-sm border border-info-line
   text-info-text text-xs px-1`.
3. **AI confidence** in the mapper (M8): `Vysoká / Střední / Nízká` as
   `text-xs` words with a 3-dot meter — not a coloured pill.

Status everywhere else is a word + glyph in the status colour (*● Přijato*,
*! Po termínu*).

## 25. Navigation

### 25.1 Desktop sidebar (≥ 1280)

232 px, `bg-sunken`, right edge `border-line`. (Glyphs in the wireframe are
placeholders for the Lucide icons listed in [02 §9](02-design-system.md#9-icons).)

```
 Javor & Partneři ▾          ← org switcher (name, role; Demo marker)
 ─────────────────────
 ⌂  Přehled
 ✉  Výjimky            247   ← inbox count
 ▤  Výpisy
 ▣  Kmen
 ☺  Klienti
 ◷  Termíny              3   ← this week
 ◫  Období a výplaty
 ─────────────────────
 ⚙  Nastavení
 ─────────────────────
 ⌘K Hledat a příkazy
 PD Petra Dvořáková ▾        ← user menu: theme, language, density, sign out
```

Items 32 px, icon 20 + label `text-base`, active item `bg-selected
text-accent-text font-medium` and `aria-current="page"`; hover `bg-hover`.
(The 2 px leading accent bar is for selected rows in lists and tables, where
it separates *selected* from *hovered*; in the navigation the three cues above
are enough — dropped in the M1 review.) The org switcher and the user menu
are buttons with the global `:focus-visible` ring — never `outline-none`.
Keyboard: `g` then `i/s/k/c/t/o/n` (go to inbox, statements, kmen, clients,
termíny, období, nastavení); shown in tooltips. Advisors see: Přehled, Výjimky
(own), Kmen (own), Klienti (own), Termíny, Výplaty.

### 25.2 Tablet (768–1279)

A 56 px icon rail with tooltips; `[` toggles the full sidebar as an overlay.

### 25.3 Phone tab bar (< 768)

Bottom tab bar, 56 px + safe area, `bg-raised border-t border-line`, 4 items +
"Více":

- Manager: **Výjimky · Kmen · Termíny · Výplaty · Více** (Více = sheet with
  Přehled, Výpisy, Klienti, Nastavení, theme, sign out).
- Advisor: **Přehled · Termíny · Výplaty · Kmen**.

Icons 20 px + label `text-xs` (always labelled), active in `accent-text`, count
pill on Výjimky/Termíny. Hidden while the keyboard is open.

*M9 review (2026-12-10):* a build with every destination in the bar (8 × 64 px)
was rejected — at 375 px the last two items render outside the screen and
cannot be reached. The bar is a 5-column grid (4 items + *Více*, advisors 4
items); test: every destination is reachable in ≤ 2 taps at 375 px in both
languages.

### 25.4 Top bar

48 px: page title (`text-lg font-semibold`; on phones the title of the current
screen), context (period switcher *„Listopad 2026 ▾“* on period-bound screens),
⌘K button, user menu (desktop) / search icon (phone). Sticky with a hairline
that appears only after scrolling.

*M1 state, accepted in the review:* below 1280 px the top bar carries the org
switcher (name truncates, the chevron sits right after the name — the trigger
is `w-auto max-w-full`, not the full bar width) and, on phones, the user
avatar; the screen title stays the page's `h1`. On desktop there is no top bar
until the period switcher and ⌘K exist; the title is the page `h1`. Both
triggers are ≥ 44 px on touch. The user menu holds language, theme (*Systém /
Světlý / Tmavý*, 02 §2.1) and sign-out; on phones it opens as an action sheet
(§13).

## 26. Pagination and infinite loading

Keyset only (architecture §8.1). Tables and lists use infinite loading with a
loader row (§9.2); deadlines and the audit log use "Načíst další" buttons
(predictable for screen readers). The total count is shown separately
(*„1 240 z 7 000“* after filters). Scroll position and loaded pages survive
back navigation (state in the URL + restored scroll).

## 27. File upload and drop zone

**Anatomy:** dashed `border-control rounded-lg` area (min 160 px tall), icon
`file-spreadsheet`, title *„Přetáhněte sem výpisy, nebo je vyberte“*, a
secondary button *Vybrat soubory* (the non-drag path), and the accepted types
*„XLSX nebo CSV, nejvýš 15 MB na soubor“*. The whole window is a drop target
while dragging files: the zone gets `border-accent-line bg-accent-subtle` and
*„Pusťte 3 soubory“*.

**Per-file rows** after selection (one row per file, 48 px):

```
 ▤ Lipova_2026-11.xlsx        LIP Lipová · šablona „Lipová 2025“    1 412 řádků   ████████░░ 80 %   Načítám…   ✕
 ▤ UNSEEN_LAYOUT.xlsx         Pojišťovna? [Vybrat ▾]               —              Neznámý formát → [Namapovat]
 ▤ Rosnicka_2026-11.csv       ROS Rosnička · Windows-1250          612 řádků     ✓ Připraveno, 2 řádky s chybou
```

States per file: queued · reading (parse progress) · needs insurer · needs
mapping · ready (rows, errors count) · uploading (chunk n/m) · paused
(offline / error, auto-resume) · imported · matching (with step) · done
(matched %) · failed (reason + action) · duplicate (*„Tento soubor už byl
nahrán 6. 12. — otevřít import“*).

Keyboard: the drop zone is a button; `Enter` opens the file picker. A11y: one
polite status line per file at milestones (parsed, uploaded, matched), not per
percent. Phone: no drop zone; a full-width *Vybrat soubory* button (the import
flow is desktop-first, but works on a phone).

## 28. Progress

| Type | Use | Look |
|---|---|---|
| Determinate bar | upload and parse of a file, matching steps, sandbox seeding | 4 px `rounded-full` track `bg-fill`, fill `bg-accent` (`bg-success-solid` when complete), `scaleX` at `dur-5`, never backwards; label with numbers *„1 412 / 1 765 řádků“* |
| Steps | import pipeline per file | *Načteno ✓ · Nahráno ✓ · Párování 3/8 · Hotovo* — text with glyphs |
| Indeterminate | unknown duration ≤ 10 s (job queued) | 4 px track with a sliding segment (`animate-progress-indeterminate`), static stripes with reduced motion, always with a text label |
| Spinner | inside buttons and fields only | 16 px, `animate-spin`, `aria-hidden` (the button is `aria-busy`) |

Over 10 s the work continues in the background with a way to leave the page
and come back ([S18], [S24]).

## 29. Money and date display

`<Amount value={minor} />` renders `1 234,50 Kč` per §02 10: tabular, nowrap,
U+2212 for negatives, `variant="delta"` adds a sign and colours shortfalls.
`<DateText date relative? />` renders a `<time dateTime>`; relative variants
(*za 6 dní*) show the absolute date in a tooltip and in the accessible name
(*„za 6 dní, 14. ledna 2027“*). Period labels (*listopad 2026*) are buttons
that open the period.

## 30. Explanation (product pattern: "why")

Every matched line, exception, expected amount and deadline has an explanation
block — the visible form of principle 1 ([01 §2](01-direction.md#2-design-principles-testable-in-review)).

```
Proč je tu tato výjimka
Pojišťovna vyplatila 312,00 Kč. Očekávali jsme 412,00 Kč:
12 % (první rok) z pojistného 3 433,33 Kč za listopad.        −100,00 Kč
Podle smlouvy s Lipovou platné od 1. 1. 2026 · pravidla v. 4    [Zobrazit řádek výpisu]
```

`text-md` sentence(s) in `max-w-prose`, the key figure right-aligned, source
links (`link` buttons) for each referenced object. The source statement row is
shown as a mini table with the raw cells exactly as in the file (mono for raw
values) — users trust what they can compare with the original.

## 31. Legal rule citation

```
 ⌂ § 2807 OZ  Výpověď musí dojít pojistiteli alespoň 6 týdnů před koncem pojistného období.
             Vypočteno z konce období 25. 2. 2027 → 14. 1. 2027 · odeslat do 7. 1. 2027 (5 pracovních dní).
             Nejde o právní radu. [Zdroj: e-Sbírka ↗]   ověřeno 8. 12. 2026
```

`landmark` icon, rule code in `font-medium`, paraphrase in `text-sm`, the
computation shown step by step, "not legal advice" in `text-fg-muted`, source
link opens in a new tab with `↗` and *„(otevře se v novém okně)“* in the
accessible name. Appears in the policy detail, the deadline row expansion and
the deadlines help.

## 32. AI mapping suggestion (M8 — the only AI in the product)

Kmen has no chat and no streaming answers. The one AI surface is the
*„Navrhnout mapování“* button in the column mapper.

| State | UI |
|---|---|
| Available | secondary button with `lightbulb` 16 + *„Navrhnout mapování“*; helper text *„Odešle záhlaví a 10 anonymizovaných řádků (jména a čísla smluv se nahradí maskou).“* with [Co se odešle?] popover showing the masked payload |
| Working | button `aria-busy`, label *„Navrhuji…“*, the mapping grid stays editable; after 3 s a line *„Obvykle do 5 s“*; cancel link |
| Suggested | each mapped column shows the field + confidence word (*Vysoká / Střední / Nízká*, 3-dot meter); low-confidence columns get a `warning-text` *„Zkontrolujte“*; the preview re-validates; nothing is saved until *Uložit šablonu* ([S21]) |
| Partly suggested | unmapped required fields keep their error *„Vyberte sloupec s číslem smlouvy“* |
| Refused / unavailable | inline `text-fg-muted`: *„Návrh teď není k dispozici. Namapujte sloupce ručně — zabere to asi 2 minuty.“* (no error colour; manual mapping is the normal path) |
| Budget used | button disabled with tooltip *„Měsíční limit návrhů je vyčerpán. Obnoví se 1. 1. 2027.“* |
| Error / timeout | *„Návrh se nepodařilo získat (vypršel čas). [Zkusit znovu]“*; one retry, then manual |

No sparkle icons, no "AI" pill, no robot ([hard ban 2]). The suggestion is
described as what it is: a pre-filled form.

## 33. Split view (inbox)

List pane (`bg-sunken`, 40 % at 1440 px, min 420 px) · 1 px `line-strong` ·
detail pane (`bg-canvas`, `max-w-detail` content). The divider is draggable
with a keyboard alternative (`Alt+←/→`) and resets on double-click. Below
1280 px the detail replaces the list (master → detail) with a back button and
`Esc`; the list keeps its scroll position.
