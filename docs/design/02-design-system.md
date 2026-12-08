# Kmen — design system

> Stage: DESIGN · 2026-12-08. Values live in
> [`src/styles/tokens.css`](../../src/styles/tokens.css); this document explains
> them. Sources: [00-research.md](00-research.md). Components use tokens only —
> the arbitrary values that are allowed are listed in §12.

## 1. How to use the tokens

`globals.css` (engineer-owned) starts with:

```css
@import "tailwindcss";
@import "../styles/tokens.css";
```

`tokens.css` clears Tailwind's default colours, shadows, radii, type sizes,
easings and animations (`--color-*: initial` etc. [S34]), so `bg-indigo-500`,
`shadow-lg` or `rounded-xl` produce **no CSS** — verified with the Tailwind
4.3.5 CLI. What remains is this system:

| Family | Utilities | Example |
|---|---|---|
| Surfaces | `bg-canvas` `bg-sunken` `bg-raised` `bg-fill` `bg-hover` `bg-pressed` `bg-selected` `bg-selected-hover` `bg-scrim` | `bg-raised shadow-popover rounded-lg` |
| Lines | `border-line` `border-line-strong` `border-control` `outline-focus` `ring-focus` | `border border-control rounded-md` |
| Text | `text-fg` `text-fg-muted` `text-fg-subtle` `text-fg-disabled` | `text-sm text-fg-muted` |
| Accent | `bg-accent` `bg-accent-hover` `text-on-accent` `text-accent-text` `bg-accent-subtle` `border-accent-line` | primary button, link |
| Status | `text-{success,warning,danger,info}-text` · `bg-…-subtle` · `border-…-line` · `bg-…-solid` · `text-on-{success,…}` | `text-danger-text` |
| Type | `text-xs` `text-sm` `text-base` `text-md` `text-lg` `text-xl` `text-2xl` `text-3xl`, `font-normal` `font-medium` `font-semibold`, `font-sans` `font-mono` | |
| Space | Tailwind spacing on a 4 px base (`p-1` = 4 px … `p-12` = 48 px) | `gap-2 px-3` |
| Radius | `rounded-sm` (4) `rounded-md` (6) `rounded-lg` (10) `rounded-full` | |
| Elevation | `shadow-popover` `shadow-dialog` `shadow-bar` | |
| Motion | `ease-enter` `ease-exit` `ease-standard` `ease-spring`; `duration-(--k-dur-2)`; `motion-safe:` | |
| Widths | `max-w-prose` `max-w-form` `max-w-dialog-{sm,md,lg}` `max-w-detail` `w-sidebar` | |

Colours never need `dark:`: every primitive is a `light-dark()` pair, so a
utility is correct in both themes ([S33]). The `dark:` variant exists only for
non-colour differences.

## 2. Colour

### 2.1 Theme mechanism

- `:root { color-scheme: light dark }` follows the operating system.
- A user's explicit choice (*Systém / Světlý / Tmavý* in the user menu) is
  stored in a cookie; the root layout renders `<html data-theme="light|dark">`
  on the server, so the first paint is right and there is no flash.
- `color-scheme` also themes native scrollbars, form controls and the date
  input ([S14]).
- High contrast: `@media (prefers-contrast: more)` is honoured by raising
  `--k-gray-9` to `--k-gray-10` and lines to `--k-gray-8` (engineer adds the
  three overrides in `globals.css`; values are tokens).

### 2.2 Neutral ramp (11 steps, hue 212, chroma ≤ 0.015)

Each step has one job in both themes ([S6]). Dark values are designed for dark
(raised surfaces lighter, sidebar darker), not inverted.

| Step | Role | Light | Dark | Utility |
|---|---|---|---|---|
| gray-1 | canvas — main content background | `oklch(0.993 0.002 212)` | `oklch(0.185 0.008 212)` | `bg-canvas` |
| gray-2 | sunken — sidebar, table header, toolbar | `oklch(0.975 0.003 212)` | `oklch(0.163 0.008 212)` | `bg-sunken` |
| gray-3 | raised — popover, menu, dialog, sheet, toast | `oklch(1 0 0)` | `oklch(0.232 0.009 212)` | `bg-raised` |
| gray-4 | fill — skeleton, progress track, neutral chip | `oklch(0.948 0.004 212)` | `oklch(0.262 0.010 212)` | `bg-fill` |
| gray-5 | line — row rules, separators | `oklch(0.918 0.005 212)` | `oklch(0.285 0.010 212)` | `border-line` |
| gray-6 | line-strong — panel and pane edges | `oklch(0.872 0.007 212)` | `oklch(0.335 0.011 212)` | `border-line-strong` |
| gray-7 | disabled text and icons (WCAG-exempt) | `oklch(0.735 0.010 212)` | `oklch(0.455 0.011 212)` | `text-fg-disabled` |
| gray-8 | control boundary (≥ 3:1) | `oklch(0.635 0.012 212)` | `oklch(0.530 0.012 212)` | `border-control` |
| gray-9 | subtle text — meta, placeholders, column headers (≥ 4.5:1) | `oklch(0.515 0.014 212)` | `oklch(0.695 0.011 212)` | `text-fg-subtle` |
| gray-10 | muted text — secondary lines | `oklch(0.430 0.015 212)` | `oklch(0.775 0.009 212)` | `text-fg-muted` |
| gray-11 | text | `oklch(0.225 0.014 212)` | `oklch(0.935 0.006 212)` | `text-fg` |

**Overlays.** `bg-hover` and `bg-pressed` are the text colour at 5 % / 9 %
(light) and 6.5 % / 11 % (dark). Because they are translucent, one token works
on canvas, sunken and raised surfaces. `bg-scrim` dims the page behind dialogs
and sheets (36 % / 62 %).

**Control boundaries at 3:1.** Inputs, checkboxes, the switch track and
segmented controls are identified by their border alone, so WCAG 1.4.11 applies
([S8]). Most systems use a pale border here and fail; Kmen uses `gray-8`
(3.2–3.7:1). Decorative separators (`line`, `line-strong`) are not required to
reach 3:1 and do not.

### 2.3 Accent *smrk* (hue 212)

| Token | Light | Dark | Used for |
|---|---|---|---|
| `accent` | `oklch(0.48 0.08 212)` | `oklch(0.76 0.085 212)` | primary button fill, checked checkbox/switch, selected-row edge, progress fill |
| `accent-hover` | `oklch(0.425 0.07 212)` | `oklch(0.81 0.078 212)` | hover/pressed primary |
| `on-accent` | white | `oklch(0.185 0.02 212)` | text on accent |
| `accent-text` | `oklch(0.465 0.08 212)` | `oklch(0.80 0.08 212)` | links, active nav item text, sort arrow |
| `accent-subtle` (= `selected`) | `oklch(0.955 0.022 212)` | `oklch(0.285 0.038 212)` | selected rows, active nav item background |
| `accent-subtle-hover` | `oklch(0.932 0.03 212)` | `oklch(0.318 0.045 212)` | hover on a selected row |
| `accent-line` | `oklch(0.78 0.06 212)` | `oklch(0.47 0.06 212)` | drop-zone border while dragging, selected card edge |
| `focus` | `oklch(0.52 0.088 212)` | `oklch(0.78 0.10 212)` | focus ring only |

**One accent, spent deliberately** ([S30]): at most **one** accent-filled
button per view (the screen's primary action); selection; focus; links. Never
for icons, headings, decoration or charts other than progress.

### 2.4 Semantic colours

Each role shares one lightness across hues so no status outshouts another
([S7]).

| Role (hue) | `-text` light / dark | `-subtle` | `-line` | `-solid` + `on-` | Used for |
|---|---|---|---|---|---|
| success (150) | L 0.47 / 0.80 | L 0.962 / 0.265 | L 0.80 / 0.43 | L 0.52 white / L 0.70 dark text | "Spárováno", matched %, "Uzavřeno", payout sent |
| warning (65–80) | L 0.495 / 0.835 | L 0.966 / 0.28 | L 0.82 / 0.47 | L 0.80 with dark text (both) | due soon, waiting statement, suggested match, amount mismatch within review |
| danger (25–27) | L 0.505 / 0.77 | L 0.962 / 0.255 | L 0.80 / 0.47 | L 0.53 / 0.56 white text | overdue, missing money, failed import, destructive button |
| info (255) | L 0.50 / 0.80 | L 0.962 / 0.27 | L 0.80 / 0.46 | L 0.52 white / L 0.72 dark text | demo banner, neutral notices, "not legal advice" note |

Rules:

- Status colour goes on **words and 12–16 px glyphs**; a `-subtle` fill is
  allowed for a single message block, a validation summary or one highlighted
  row — never a whole table, never a page background.
- Colour is never the only signal (WCAG 1.4.1): every status also has a word or
  an icon shape.
- **Money:** negative amounts use U+2212 "−" in `text-fg`. Only *shortfalls*
  (underpaid delta, missing payment, an overdue claim) use `text-danger-text`.
  Overpayments are `text-fg` with a "+" sign.
- **Data visualisation** is limited to progress and proportion bars (matched %
  per import, statement completeness): `accent` or `success-solid` on `fill`,
  both ≥ 3:1 against the track.

### 2.5 Contrast, verified by script

`node docs/design/tools/contrast.mjs` parses `tokens.css`, converts OKLCH to
sRGB ([S36]), composites translucent overlays onto the surface beneath, and
checks WCAG 2.2 AA thresholds — 4.5:1 for text, 3:1 for UI boundaries, focus
indicators and graphics ([S8]). It exits non-zero on any failure; the engineer
adds it to CI (`npm run design:contrast`). It also reports any colour outside
the sRGB gamut ([S5]); after two rounds of tuning there are none.

Surfaces checked for every text colour: canvas (`gray-1`), sunken (`gray-2`),
raised (`gray-3`), hover over canvas, and the selected row (`accent-subtle`).

| Pair | Foreground | Background | Min | Light | Dark |
|---|---|---|---|---|---|
| Text | `k-gray-11` | `k-gray-1` | 4.5:1 | 16.72 | 15.40 |
| Text | `k-gray-11` | `k-gray-2` | 4.5:1 | 15.87 | 15.98 |
| Text | `k-gray-11` | `k-gray-3` | 4.5:1 | 17.05 | 13.87 |
| Text | `k-gray-11` | `k-hover>k-gray-1` | 4.5:1 | 15.15 | 13.37 |
| Text | `k-gray-11` | `k-accent-subtle` | 4.5:1 | 15.05 | 11.74 |
| Text muted | `k-gray-10` | `k-gray-1` | 4.5:1 | 7.90 | 9.17 |
| Text muted | `k-gray-10` | `k-gray-2` | 4.5:1 | 7.50 | 9.51 |
| Text muted | `k-gray-10` | `k-gray-3` | 4.5:1 | 8.06 | 8.26 |
| Text muted | `k-gray-10` | `k-hover>k-gray-1` | 4.5:1 | 7.16 | 7.96 |
| Text muted | `k-gray-10` | `k-accent-subtle` | 4.5:1 | 7.11 | 6.98 |
| Text subtle | `k-gray-9` | `k-gray-1` | 4.5:1 | 5.49 | 6.87 |
| Text subtle | `k-gray-9` | `k-gray-2` | 4.5:1 | 5.21 | 7.12 |
| Text subtle | `k-gray-9` | `k-gray-3` | 4.5:1 | 5.59 | 6.18 |
| Text subtle | `k-gray-9` | `k-hover>k-gray-1` | 4.5:1 | 4.97 | 5.96 |
| Text subtle | `k-gray-9` | `k-accent-subtle` | 4.5:1 | 4.94 | 5.23 |
| Text subtle on pressed row | `k-gray-9` | `k-pressed>k-gray-1` | 4.5:1 | 4.59 | 5.27 |
| Text subtle on pressed row | `k-gray-9` | `k-accent-subtle-hover` | 4.5:1 | 4.62 | 4.64 |
| Text muted on status tints (banners) | `k-gray-10` | `k-info-subtle` | 4.5:1 | 7.22 | 7.42 |
| Text muted on status tints (banners) | `k-gray-10` | `k-warning-subtle` | 4.5:1 | 7.29 | 7.24 |
| Text muted on status tints (banners) | `k-gray-10` | `k-danger-subtle` | 4.5:1 | 7.18 | 7.86 |
| Text muted on status tints (banners) | `k-gray-10` | `k-success-subtle` | 4.5:1 | 7.29 | 7.42 |
| Disabled text (exempt) | `k-gray-7` | `k-gray-1` | info | 2.29 | 2.57 |
| Disabled text (exempt) | `k-gray-7` | `k-gray-3` | info | 2.34 | 2.31 |
| Accent text / link | `k-accent-text` | `k-gray-1` | 4.5:1 | 6.62 | 10.23 |
| Accent text / link | `k-accent-text` | `k-gray-2` | 4.5:1 | 6.29 | 10.61 |
| Accent text / link | `k-accent-text` | `k-gray-3` | 4.5:1 | 6.75 | 9.21 |
| Accent text / link | `k-accent-text` | `k-accent-subtle` | 4.5:1 | 5.96 | 7.79 |
| On accent (primary button) | `k-on-accent` | `k-accent` | 4.5:1 | 6.33 | 8.90 |
| On accent (primary button) | `k-on-accent` | `k-accent-hover` | 4.5:1 | 8.05 | 10.55 |
| Primary button edge | `k-accent` | `k-gray-1` | 3:1 | 6.21 | 8.92 |
| Primary button edge | `k-accent` | `k-gray-3` | 3:1 | 6.33 | 8.04 |
| Control boundary | `k-gray-8` | `k-gray-1` | 3:1 | 3.35 | 3.54 |
| Control boundary | `k-gray-8` | `k-gray-2` | 3:1 | 3.18 | 3.67 |
| Control boundary | `k-gray-8` | `k-gray-3` | 3:1 | 3.41 | 3.19 |
| Focus ring | `k-focus` | `k-gray-1` | 3:1 | 5.22 | 9.61 |
| Focus ring | `k-focus` | `k-gray-2` | 3:1 | 4.95 | 9.97 |
| Focus ring | `k-focus` | `k-gray-3` | 3:1 | 5.32 | 8.66 |
| Focus ring | `k-focus` | `k-accent-subtle` | 3:1 | 4.70 | 7.32 |
| Checked checkbox / switch on | `k-accent` | `k-gray-1` | 3:1 | 6.21 | 8.92 |
| Checked checkbox / switch on | `k-accent` | `k-gray-3` | 3:1 | 6.33 | 8.04 |
| Checked checkbox / switch on | `k-accent` | `k-accent-subtle` | 3:1 | 5.59 | 6.80 |
| Selected row edge (accent bar) | `k-accent` | `k-accent-subtle` | 3:1 | 5.59 | 6.80 |
| Success text | `k-success-text` | `k-gray-1` | 4.5:1 | 6.36 | 10.43 |
| Success text | `k-success-text` | `k-gray-3` | 4.5:1 | 6.48 | 9.39 |
| Success text | `k-success-text` | `k-success-subtle` | 4.5:1 | 5.86 | 8.44 |
| Warning text | `k-warning-text` | `k-gray-1` | 4.5:1 | 6.18 | 11.05 |
| Warning text | `k-warning-text` | `k-gray-3` | 4.5:1 | 6.30 | 9.95 |
| Warning text | `k-warning-text` | `k-warning-subtle` | 4.5:1 | 5.71 | 8.72 |
| Danger text | `k-danger-text` | `k-gray-1` | 4.5:1 | 6.30 | 8.52 |
| Danger text | `k-danger-text` | `k-gray-3` | 4.5:1 | 6.43 | 7.67 |
| Danger text | `k-danger-text` | `k-danger-subtle` | 4.5:1 | 5.72 | 7.30 |
| Danger text | `k-danger-text` | `k-accent-subtle` | 4.5:1 | 5.67 | 6.49 |
| Info text | `k-info-text` | `k-gray-1` | 4.5:1 | 5.91 | 9.99 |
| Info text | `k-info-text` | `k-gray-3` | 4.5:1 | 6.03 | 8.99 |
| Info text | `k-info-text` | `k-info-subtle` | 4.5:1 | 5.40 | 8.08 |
| On success solid | `k-success-on-solid` | `k-success-solid` | 4.5:1 | 5.20 | 7.41 |
| On warning solid | `k-warning-on-solid` | `k-warning-solid` | 4.5:1 | 8.52 | 9.18 |
| On danger solid | `k-danger-on-solid` | `k-danger-solid` | 4.5:1 | 5.82 | 5.07 |
| On info solid | `k-info-on-solid` | `k-info-solid` | 4.5:1 | 5.54 | 7.59 |
| Progress fill vs track | `k-success-solid` | `k-gray-4` | 3:1 | 4.47 | 6.10 |
| Progress fill (accent) vs track | `k-accent` | `k-gray-4` | 3:1 | 5.44 | 7.38 |
| Danger solid edge | `k-danger-solid` | `k-gray-1` | 3:1 | 5.71 | 3.67 |
| Danger solid edge | `k-danger-solid` | `k-gray-3` | 3:1 | 5.82 | 3.31 |

126 checks, 0 failures.

Rules the table implies:

- `text-fg-subtle` is the lowest text colour allowed for content. It passes on
  every surface including selected and pressed rows (≥ 4.5:1).
- `text-fg-disabled` (≈ 2.3:1) is only for disabled controls, which WCAG exempts;
  never for information.
- Text on the warning solid is always dark (`on-warning`), in both themes.

## 3. Typography

### 3.1 Families

| Token | Stack | Use |
|---|---|---|
| `font-sans` | IBM Plex Sans (variable, `wght` 400/500/600) | everything by default |
| `font-mono` | IBM Plex Mono 400/500 | policy numbers, file names, rule arguments (`LP-`), keyboard keys, hashes |

Loaded by `next/font/google` with `subsets: ['latin', 'latin-ext']` (Czech is in
Latin Extended-A) and `display: 'swap'`, self-hosted ([S35]). Reasons:
[01 §4](01-direction.md#4-typography).

### 3.2 Scale

Fixed sizes in the app ([S4]: fluid type only on the landing page, where the
headline uses `clamp(1.875rem, 1.2rem + 2.5vw, 2.75rem)`). Base 14 px; UI steps
follow a **1.125 ratio** (12 → 14 → 16 → 18 → 20, rounded to whole pixels);
13 px is the dense-table step between 12 and 14; display steps 24 and 30 follow
**1.2 / 1.25**. Line heights sit on the 4 px grid except 13/18, which is
centred in 32 px rows.

| Token | Size / line | Tracking | Weights | Use |
|---|---|---|---|---|
| `text-xs` | 12 / 16 | +0.01em | 400, 500 | meta, timestamps, column headers, kbd hints, badges |
| `text-sm` | 13 / 18 | 0 | 400, 500 | table cells, secondary lines, helper text |
| `text-base` | 14 / 20 | 0 | 400, 500 | UI default: body, buttons, inputs (desktop), nav |
| `text-md` | 16 / 24 | 0 | 400, 500 | reading text (explanations), **all inputs on phones**, phone body |
| `text-lg` | 18 / 24 | −0.005em | 600 | section, sheet and dialog titles |
| `text-xl` | 20 / 28 | −0.01em | 600 | page titles |
| `text-2xl` | 24 / 32 | −0.015em | 600 | key figures (overview, period close totals) |
| `text-3xl` | 30 / 36 | −0.02em | 600 | sign-in headline only |

### 3.3 Rules

- **Weights:** 400 text, 500 interactive labels and emphasised cells (amounts in
  totals rows), 600 headings and key figures. No 700; no italics in the UI
  except quoted source text.
- **Hierarchy by size, weight and colour — not boxes** ([S1]). A page title is
  `text-xl font-semibold text-fg`; its context line `text-sm text-fg-muted`.
- **Numbers:** every numeric cell, amount, count, date and percentage gets
  `tabular-nums` (Plex is tabular by default; the class guards fallbacks) and is
  **right-aligned** in tables, with the column header right-aligned too ([S14],
  [P9]). Amounts never wrap (`whitespace-nowrap`).
- **Identifiers** in `font-mono text-sm`, never truncated in the middle of a
  segment; if space runs out, truncate the client name instead.
- **Uppercase:** never for words. Only for three-letter insurer codes, which are
  uppercase by nature.
- **Truncation:** one line with an ellipsis and the full text in a tooltip and in
  the accessible name; names in cards may wrap to two lines (`line-clamp-2`).
- **Language:** `<html lang="cs">` or `lang="en"` from the profile, so screen
  readers and hyphenation use the right language; hyphenation `manual` (never
  auto-hyphenate names or numbers).

## 4. Space and layout

### 4.1 Spacing scale (4 px base)

`--spacing: 0.25rem`: `1` = 4 px, `2` = 8, `3` = 12, `4` = 16, `5` = 20,
`6` = 24, `8` = 32, `10` = 40, `12` = 48, `16` = 64.

**Rhythm (grouping, not uniform gaps)** ([S1]):

| Relationship | Gap |
|---|---|
| Inside a control (icon ↔ label) | 6–8 px (`gap-1.5`/`gap-2`) |
| Label ↔ field, title ↔ context line | 4–6 px |
| Related items (fields in a group, toolbar buttons) | 8–12 px |
| Groups inside a section | 24 px |
| Sections of a page | 32–48 px |
| Page padding | 24 px desktop, 20 px tablet, 16 px phone |

### 4.2 App shell and grid

```
Desktop ≥ 1280                          Tablet 768–1279                Phone < 768
┌────────┬──────────────────────────┐   ┌──┬────────────────────────┐  ┌────────────────────┐
│sidebar │ top bar 48 (title, ⌘K,   │   │56│ top bar 48             │  │ top bar 48 (title, │
│ 232 px │  period, user)           │   │px│                        │  │  ⌘K/search, user)  │
│ sunken │──────────────────────────│   │ra│ content, 20 px pad     │  │ content, 16 px pad │
│        │ content, 24 px padding   │   │il│                        │  │                    │
│        │ fluid width; data screens│   │  │                        │  │                    │
│        │ full-bleed               │   │  │                        │  ├────────────────────┤
└────────┴──────────────────────────┘   └──┴────────────────────────┘  │ tab bar 56 + safe  │
                                                                         └────────────────────┘
```

- Data screens (inbox, book, lines, statements, deadlines) use the full content
  width; their internal columns are defined per screen in 04.
- Forms and settings: one column, `max-w-form` (640 px), label above field.
- Reading text: `max-w-prose` (65ch) ([S2], [S3]).
- Overlays: `max-w-dialog-sm` 400, `-md` 560, `-lg` 840 px.
- Breakpoints: phone < 768 (`md`), tablet 768–1279, desktop ≥ 1280 (`xl`).
- Phone: `env(safe-area-inset-*)` padding on the top bar, tab bar, bulk bar and
  bottom sheets; `viewport-fit=cover`; 100dvh layouts so the on-screen keyboard
  does not hide sticky footers.
- `scroll-padding-top` equals the sticky header height on every scroll
  container, so focused rows are never hidden under it (WCAG 2.4.11, [S8]).

### 4.3 Density modes

| Mode | Row | Cell padding | Text | Default for |
|---|---|---|---|---|
| Kompaktní / Compact | 32 px (`--k-row-compact`) | 8 px × 0 | `text-sm` | book, statement lines, payouts (desktop) |
| Pohodlné / Comfortable | 40 px (`--k-row-comfortable`) | 12 px × 0 | `text-sm` | tablets; user option on desktop |
| Inbox | 56 px two lines (`--k-row-inbox`) | 12 px | `text-base` + `text-sm` | inbox list |
| Touch | ≥ 48 px cards/rows | 16 px | `text-md` + `text-sm` | phone everywhere |

Toolbars and the bulk bar match the row size (32 → 32 px controls) ([S23]). The
density choice is saved per user and screen.

## 5. Touch targets and focus

- **Desktop:** controls 32 px tall (`--k-control-md`); toolbar icon buttons
  28 px with an invisible hit area padded to 32 px; never below the WCAG 2.2
  minimum of **24 × 24 CSS px** ([S8] 2.5.8, [S14]).
- **Touch layouts (< 1280 px with coarse pointer, and all phones):** every
  control ≥ **44 × 44 px** (`--k-control-lg`, Apple's default control size
  [S10]); list rows ≥ 48 px; 8 px between adjacent targets ([S11]). Rule:
  `@media (pointer: coarse)` raises `--k-control-sm` and `--k-control-md` to
  44 px — in `tokens.css` since the M1 review, which measured 28 px small
  controls on a phone. Components that hard-code a height (`h-8`, `size-10`,
  `min-h-10`) bypass this rule and are defects.
- **Focus:** `:focus-visible` only ([S14]) — `outline: 2px solid var(--color-focus);
  outline-offset: 2px; border-radius: inherit`. Inside grids and lists the
  outline is inset (`outline-offset: -2px`) so neighbours do not clip it. The
  ring is ≥ 3:1 against every surface (table above). Never `outline: none`
  without a replacement.
- **Focus order** follows reading order; overlays trap focus and return it to
  the trigger; skip link "Přeskočit na obsah / Skip to content" is the first tab
  stop.

## 6. Radius

| Token | Value | Use |
|---|---|---|
| `rounded-sm` | 4 px | checkbox, badge, `kbd`, inline code, menu items, table row selection highlight |
| `rounded-md` | 6 px | buttons, inputs, selects, segmented controls, tooltips |
| `rounded-lg` | 10 px | popovers, menus, dialogs, sheets (top corners), toasts, drop zone |
| `rounded-full` | — | avatar, switch, progress track, count pill |

**Nesting rule:** inner radius = outer radius − padding. A menu (10 px) with
4 px padding has 6 px items; a 6 px input inside a 10 px dialog section with
4 px inset is fine. Never put a radius larger than its container's.

Tables, the sidebar and page sections have **no radius** — they are part of the
page, not cards.

## 7. Elevation

Borders and background steps first; shadows only where something floats over
the page ([S1], [S13]).

| Level | Surface | Separation | Examples |
|---|---|---|---|
| 0 — page | `bg-canvas` | — | content area, tables |
| −1 — recessed | `bg-sunken` | 1 px `line` | sidebar, table header, toolbar, inbox list pane |
| 1 — pane | `bg-canvas` | 1 px `line-strong` | inbox detail pane, policy side panel |
| 2 — floating | `bg-raised` | `shadow-popover` (ring + 2 soft layers) | menus, popovers, combobox list, tooltip (no shadow, solid `fg` background) |
| 3 — modal | `bg-raised` | `shadow-dialog` + `bg-scrim` | dialog, bottom sheet, command palette |
| bar | `bg-raised` | `shadow-bar` | bulk-action bar, toast |

No cards inside cards. Overview "figures" are typographic blocks separated by
hairlines, not shadowed cards.

## 8. Motion

### 8.1 Tokens

| Token | Value | For |
|---|---|---|
| `--k-dur-1` | 100 ms | hover/press colour, checkbox tick, switch thumb |
| `--k-dur-2` | 150 ms | tooltip, menu, popover enter; toast and popover exit; bar exit |
| `--k-dur-3` | 200 ms | dialog and sheet enter, bulk bar enter, row removal |
| `--k-dur-4` | 300 ms | group collapse, panel resize, inbox split change |
| `--k-dur-5` | 400 ms | number counters and progress bars only |
| `--k-dur-spring` | 360 ms | bottom-sheet settle after drag (with `--ease-spring`) |
| `--ease-enter` | `cubic-bezier(0.05, 0.7, 0.1, 1)` | anything appearing (M3 emphasized decelerate [S12]) |
| `--ease-exit` | `cubic-bezier(0.3, 0, 0.8, 0.15)` | anything leaving (M3 emphasized accelerate) |
| `--ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | in-place moves and colour changes (M3 standard) |
| `--ease-spring` | `linear(…)` ζ = 0.86, 0.5 % overshoot | sheet settle only; generated by `tools/spring.mjs` |
| `--k-shift-xs/sm/md` | 2 / 4 / 8 px (0 with reduced motion) | enter/exit offsets |
| `--k-scale-enter` | 0.98 (1 with reduced motion) | popover/dialog start scale |

### 8.2 Rules

1. Animate **only `transform` and `opacity`** (and colour for hover). Never
   `width`, `height`, `top`, `left`, never `transition: all` ([S13], [S14]).
   Removing rows or groups is a fade of the leaving element plus a FLIP
   `translateY` of the elements below it — never an animated height.
2. **Interruptible:** CSS transitions (not keyframes) for state changes, so a
   reversal starts from the current position ([S15]). Colour transitions name
   their properties (`transition-[color,background-color,border-color]`);
   `transition-colors` also animates `outline-color`, so the focus ring fades
   in from the text colour on every `Tab`.
3. **Exit faster than enter** by 50 ms ([S13]).
4. **No animation for keyboard-repeated actions**: `j/k`, arrow keys, `x`,
   selection, focus moves, command-palette filtering, tab switches ([S15], [S16]).
5. **Reduced motion is no-motion-first** ([S17]): movement is added inside
   `motion-safe:`; tokens set `--k-shift-*` to 0 and `--k-scale-enter` to 1 so
   overlays fade; counters jump to the final value; the skeleton pulse stops;
   the indeterminate bar becomes a static striped track with a text label.
6. Feedback is never slower than 400 ms after an action ([S19]); anything
   longer shows progress.
7. Loaders appear only after **300 ms** (`animate-appear-delayed`) and stay at
   least 400 ms once shown, to avoid flicker ([S14], [S24]).

### 8.3 Catalogue (every animation in the product)

| What | Trigger | Animation | Duration / easing |
|---|---|---|---|
| Button, row, item hover | pointer | background colour | `dur-1` standard |
| Button press | pointer down | `scale(0.98)` | `dur-1` standard; none on keyboard |
| Checkbox tick, switch thumb | toggle | opacity / `translateX` | `dur-1` standard |
| Tooltip | hover 500 ms, then 0 ms for neighbours | opacity + `translateY(var(--k-shift-xs))` | `dur-2` enter |
| Menu, popover, combobox list | open | opacity + `scale(--k-scale-enter)` from the trigger side (`transform-origin` = trigger) | `dur-2` enter / 100 ms exit |
| Dialog | open | opacity + `translateY(var(--k-shift-md))`; scrim fades | `dur-3` enter / `dur-2` exit |
| Bottom sheet (phone) | open | `translateY(var(--k-shift-sheet) → 0)` | `dur-3` enter / `dur-2` exit; drag release uses `ease-spring` |
| Bulk-action bar | first row selected | rises `translateY(8px)` + fade | `dur-3` enter / `dur-2` exit |
| Toast | added | `translateY(8px)` + fade from the bottom edge | `dur-3` enter / `dur-2` exit |
| Resolved rows leave the inbox list | resolve | row fades; rows below move up (FLIP `translateY`) | `dur-3` exit; `dur-4` move |
| Group disappears after "make it a rule" | rematch done | group header fades, following groups move up | `dur-4` standard |
| Counters (inbox total, group counts, matched %) | value changes after an action | number counts toward the target, tabular figures so width is stable | `dur-5` standard; jumps with reduced motion |
| Progress bars (upload, parse, match) | progress events | `scaleX` of the fill | `dur-5` standard, never backwards |
| Skeleton | loading > 300 ms | opacity pulse 1 → 0.55 | 1.6 s loop; static with reduced motion |
| Split view detail | next exception | **none** (content swaps in the same frame) | — |
| Optimistic rollback | conflict | row background flashes `danger-subtle` once, then fades back | appears at once; fades out over `dur-5`, `ease-standard` |
| Page navigation | route change | **none**; skeleton only if > 300 ms | — |

## 9. Icons

- **One library: Lucide** (ISC, tree-shakable React components) ([S28]).
- **Stroke 1.5 px at every size** — `strokeWidth={1.5}` with `nonScalingStroke`.
- **Sizes:** 16 px in dense UI (tables, buttons, menus), 20 px in navigation and
  on phones, 12 px only for inline status glyphs next to `text-xs`.
- **Colour:** `currentColor`; icons take the colour of their label.
- **Icons support labels and rarely replace them.** Icon-only buttons are
  allowed in table toolbars and row actions only, always with a visible
  tooltip and an `aria-label`. Navigation items always have text.
- **Optical alignment:** 16 px icons sit on the text's cap height
  (`translate-y-px` against 14 px text, documented exception §12).

Icon vocabulary (one icon per concept):

| Concept | Lucide icon |
|---|---|
| Inbox / exceptions | `inbox` |
| Statements | `file-spreadsheet` |
| Book | `book-open` |
| Clients | `users` |
| Deadlines | `calendar-clock` |
| Periods / payouts | `wallet` |
| Settings | `settings-2` |
| Unknown policy | `circle-help` |
| Suggested match | `git-compare-arrows` |
| Amount mismatch | `scale` |
| Unexpected clawback | `undo-2` |
| Missing payment | `circle-dashed` |
| Duplicate line | `copy` |
| Normalisation rule | `list-checks` (no "magic wand" or sparkle icons anywhere) |
| Legal source | `landmark` |
| AI mapping suggestion (M8) | `lightbulb` with the text "Navrhnout mapování / Suggest mapping" |
| Received / waiting / missing / overdue | `circle-check` / `circle` / `minus` / `circle-alert` |

## 10. Money, numbers and dates

Formatting lives in `src/shared/format.ts` (engineer) and follows these rules
([S31], [S32]). The UI language `en` formats with the **`en-GB`** locale tag
(day before month, `15 Dec 2026`); a bare `en` resolves to `en-US`
(`12/15/2026`), which the M1 review found in the pending-invitation dates.

| Value | cs | en | Rule |
|---|---|---|---|
| Money | `1 234,50 Kč` | `CZK 1,234.50` | `Intl.NumberFormat(locale, { style: 'currency', currency: 'CZK' })`; en uses `currencyDisplay: 'code'`; always 2 decimals in tables, 0 decimals allowed in summaries above 10 000 Kč (`486 214 Kč`) |
| Negative money | `−41 200,00 Kč` | `−CZK 41,200.00` | replace the hyphen-minus from `Intl` with U+2212 via `formatToParts` |
| Delta | `−100,00 Kč` / `+12,40 Kč` | same | `signDisplay: 'exceptZero'`; shortfall in `text-danger-text` |
| Large counts | `5 712` | `5,712` | `Intl.NumberFormat`, never compact notation in tables |
| Percent | `96,3 %` | `96.3%` | 1 decimal for match rates; Czech puts a space before `%` (Intl does) |
| Rate | `12,00 %` | `12.00%` | basis points ÷ 100 |
| Date | `8. 12. 2026` | `8 Dec 2026` | `cs-CZ` numeric; replace U+0020 with U+00A0 so dates never break |
| Date in sentence | `14. ledna` | `14 Jan` | day + month (genitive in cs); year only if not the current year |
| Period | `listopad 2026` | `November 2026` | month + year |
| Relative | `za 6 dní`, `včera` | `in 6 days`, `yesterday` | `Intl.RelativeTimeFormat({ numeric: 'auto' })` for ≤ 14 days, otherwise the date; the absolute date is always in a `<time datetime>` with a tooltip (desktop hover, phone long-press) |
| Policy number | as written, mono | same | never reformatted; the canonical key is shown only in explanations |

Non-breaking spaces: between number and currency, inside dates, between `§` and
its number (`§ 2807`), after one-letter Czech prepositions in long text
(*v listopadu*, *k 14. lednu*) — the i18n layer applies the last rule to
paragraphs, not to UI labels.

## 11. Accessibility baseline (applies to every component)

- WCAG 2.2 AA; contrast by script (§2.5); focus ring (§5); targets (§5).
- Live regions: one polite `role="status"` region in the app shell for results
  of bulk actions, imports and counters; one `role="alert"` region for errors
  that need attention ([S25], [S8] 4.1.3).
- Reflow: every screen works at 320 px width without horizontal page scrolling
  (tables scroll inside their own container) ([S8] 1.4.10).
- Every drag interaction has a click/tap alternative (drop zone → file picker;
  sheet drag → close button) ([S8] 2.5.7).
- Sign-in allows password managers and paste; no cognitive tests ([S8] 3.3.8);
  Turnstile runs invisibly.
- Forms keep the user's input on error and pre-fill what is known ([S8] 3.3.7).

## 12. Allowed exceptions to "tokens only"

Arbitrary values are allowed only here:

| Where | Value | Why |
|---|---|---|
| Icon optical alignment | `translate-y-px` / `-translate-y-px` | cap-height alignment of 16 px icons against 13–14 px text |
| Virtualised rows | inline `transform: translateY(…)` / `height` from TanStack Virtual | computed positions |
| Progress fill | inline `transform: scaleX(n)` | computed |
| Column widths | `style={{ width: column.getSize() }}` | user-resizable columns |
| Safe areas | `pb-[env(safe-area-inset-bottom)]` and siblings | device insets |
| Landing headline | `text-[clamp(1.875rem,1.2rem+2.5vw,2.75rem)]` | the only fluid type ([S4]) |
| Grid templates | `grid-cols-[…]` in the inbox split and book layout | layout definitions documented per screen in 04 |

Everything else uses tokens; a lint rule (engineer, M0) flags other `[...]`
values in class names.
