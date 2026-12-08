# Prototypes

Static HTML prototypes of the four hero screens. They use the real
[`src/styles/tokens.css`](../../../src/styles/tokens.css) compiled by the real
Tailwind CSS 4 compiler, Tailwind utility classes exactly as the app will use
them, IBM Plex from Google Fonts and Lucide icons from unpkg (both only here;
the app self-hosts fonts and bundles icons). Data is the fictional demo
brokerage from [docs/04](../../04-domain-and-seed-data.md).

| Prototype | Screen spec | Shows |
|---|---|---|
| [`inbox.html`](inbox.html) | [04 §6](../04-screens.md#6-exceptions-inbox-výjimky--hero-screen) | grouped exceptions, rule suggestion, active vs checked rows, bulk bar, explanation, decisions with shortcuts, payment history |
| [`book.html`](book.html) | [04 §7](../04-screens.md#7-book-of-business-kmen-and-policy-detail) | saved view, filter tokens, sticky header and frozen identifier column, 32 px rows (22 visible), sort, selection, totals footer; phone cards |
| [`import.html`](import.html) | [04 §4](../04-screens.md#4-import-importovat-výpisy--signature-flow) | 12 files mid-import (done / matching / uploading / queued / unknown layout), pipeline steps, preview with row errors |
| [`deadlines.html`](deadlines.html) | [04 §10](../04-screens.md#10-deadlines-termíny--hero-screen-for-the-phone) | advisor view grouped by week, overdue, relative dates, § 2807 OZ citation with the computation; phone cards with 44 px actions |

## Rebuild and re-render

```bash
node docs/design/tools/build-prototypes.mjs   # compiles prototypes.css from tokens.css
node docs/design/tools/screenshot.mjs         # 375×812 and 1440×900, light and dark → ../screenshots
node docs/design/tools/contrast.mjs           # WCAG check of every token pair
```

`screenshot.mjs` needs Playwright (`npx playwright install chromium`); it waits
until fonts and icons are really loaded and retries, so a flaky CDN request
never lands in a screenshot.

## Critique log (what the screenshots showed, and what changed)

**Inbox**
1. *Iteration 1:* the active row and the checked rows had the same tint — the
   user could not tell which exception the detail pane showed. → Active row is
   `bg-canvas` (lighter than the list) with the accent bar; checked rows are
   `bg-selected`.
2. Every amount was red: a red column reads as an alarm, not information. →
   Rows use `text-fg`; red stays on the group total (*chybí 41 200 Kč*) and the
   detail's *Chybí* figure.
3. *„Nepřišla platba za listopad“* repeated on every row duplicated the group
   title. → Rows show client, policy number and amount; the cause lives in the
   group header.
4. The `kbd` hint on the accent button was invisible (white on white); the org
   name in the switcher was truncated; the rule suggestion wrapped into three
   lines. → Dedicated on-accent `kbd`; the "Demo" pill replaced by a second line
   *Sdílená ukázka*; shorter rule copy with the button inline.
5. Phones showed selection tints without a selection mode, and the 247 count
   overlapped the tab icon. → Tints only from `md` up; count badge offset with a
   2 px ring in the bar colour.
6. *Iteration 2:* the bulk bar wrapped *Do reklamace* onto two lines and the
   bar's sum did not match the checked rows. → Two actions + overflow menu,
   `whitespace-nowrap`; sum corrected (6 578,20 Kč).
7. *Iteration 3:* a dark render came out without icons and with a fallback
   mono font (CDN hiccup). → The screenshot tool now waits for fonts and icons
   and retries.

**Book**
1. Frozen identifier cells painted over the totals footer. → Footer and bulk bar
   raised to the right layer (`--k-z-bulkbar`, `--k-z-nav`).
2. Phone meta line wrapped into an orphan line starting with "·". → One
   truncating line.

**Deadlines**
1. Rows were ~170 px tall with outlined *Hotovo* buttons everywhere — airy and
   boxy for a work list. → Two-line rows (date + relative in the date column;
   one secondary line with policy, insurer, deadline and the § link), ghost
   actions on desktop.
2. On phones the expanded legal citation filled the whole screen. → Citation
   collapsed on phones (opens on tap); cards keep one outlined 44 px *Hotovo*.
3. *„po termínu 2 dny“* wrapped in the date column. → Column widened to 112 px.

**Import**
1. Preview headers repeated the same word twice (field and raw header). → The
   raw header is shown only when it differs from the field.
2. Progress bars on every file (including queued and done) were noise. → Bars
   only on files that are uploading or matching.
3. Phone: the done status collided with the row count. → Status truncates.
4. The dark `danger-subtle` error rows were too heavy. → Dark chroma lowered
   0.050 → 0.036 (contrast re-checked: 7.30:1).

## Hard-ban check (on the final screenshots)

No gradients, glass or glow · no emoji or sparkle icons · no template landing ·
no cards inside cards and no shadowed card grid (phone cards are flat, bordered,
one level) · no default Tailwind palette (it cannot compile) · real Czech copy,
no placeholders · badges only as navigation counts · no decorative motion · dark
theme is `L 0.185`, not black · layouts are left-aligned with grouped spacing ·
empty and error states are specified with real copy in 04.
