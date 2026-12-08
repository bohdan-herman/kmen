# ADR 0014 — Data grid and UI primitives

- Status: accepted (2026-12-08) — proposed by the architecture stage, primitives
  confirmed and refined by the design stage (see "Design review" below)
- Date: 2026-12-08

## Context

Two hero screens are large tables (book of business: 7,000 policies; statement
lines: 10k per import, 110k per year) and one is an inbox list with groups,
keyboard triage and bulk actions. Sorting and filtering happen on the server
(keyset pagination); the client renders a window and holds the selection.

Facts verified on 2026-12-08: `@tanstack/react-table` **9.3.1** is stable
(released 2026-08-04 as 9.0.0); v9 renames `useReactTable` to `useTable`,
requires a `features` option, and is "the first version… compatible with the
React Compiler", while v8's `useReactTable` is flagged by React's
`incompatible-library` lint ([migration](https://tanstack.com/table/latest/docs/framework/react/guide/migrating),
[React Compiler](https://tanstack.com/table/latest/docs/framework/react/guide/react-compiler)).
`@tanstack/react-virtual` 3.14.x supports React 19; set `useFlushSync: false` to
avoid a React 19 warning ([virtual](https://tanstack.com/virtual/latest/docs/framework/react/react-virtual)).

Design requirements that the primitives must meet (from
[docs/design](../design/03-components.md)): Czech date and number input
(`8. 12. 2026`, `1 234,50`, Monday-first calendars); APG-conformant keyboard
behaviour for grids, lists, menus, comboboxes and dialogs; styling through data
attributes with our tokens only; a bottom-sheet presentation of dialogs on
phones; toasts in a landmark region that never steal focus.

## Decision

- **Grid (book, statement lines, clients, payouts):** TanStack Table v9 (column
  model, sizing, visibility, row selection) + TanStack Virtual (rows; columns
  only on the statement-lines view). Server owns sort/filter/pagination: the
  table is `manualSorting`, `manualFiltering`, with an infinite keyset loader
  (100 rows per page) and a total count query run separately and cached per
  filter for 30 s in memory on the client.
- **Grid accessibility:** the WAI-ARIA APG grid pattern (one tab stop, roving
  focus, `aria-rowcount`/`aria-rowindex` for virtualised rows, `aria-sort`,
  Space toggles selection, Shift+click/Shift+Space range); bulk-action bar
  announced via a live region. The import preview, whose cells are not
  interactive, is a plain `<table>`.
- **Primitives: React Aria Components (RAC)**, styled only with tokens from
  `src/styles/tokens.css` through RAC's `data-*` state attributes. Mapping:

  | Need | RAC component |
  |---|---|
  | Buttons, toggle buttons, segmented controls | `Button`, `ToggleButton`, `ToggleButtonGroup` |
  | Text, number and money fields | `TextField`, `NumberField` (locale `cs-CZ` / `en-GB` via `I18nProvider`) |
  | Select, combobox, async search | `Select`, `ComboBox` (+ `useAsyncList`), `Autocomplete` for the command palette |
  | Dates (snooze, policy periods) | `DatePicker`, `DateRangePicker`, `Calendar` with `@internationalized/date` |
  | Checkbox, switch, radio | `Checkbox`, `Switch`, `RadioGroup` |
  | Menus, popovers, tooltips | `MenuTrigger`/`Menu`, `Popover`, `TooltipTrigger` |
  | Dialogs and phone bottom sheets | `Modal` + `Dialog` (the same component positioned as a sheet below 768 px) |
  | **Exceptions inbox list** | `GridList` (`selectionMode="multiple"`, `selectionBehavior="toggle"`) inside `Virtualizer` with a fixed 56 px row; `j/k/x` are mapped onto RAC's own focus and selection so keyboard and screen-reader behaviour stay consistent |
  | Tabs | `Tabs` |
  | Toasts | `UNSTABLE_ToastRegion` / `UNSTABLE_ToastQueue`, **wrapped** in one `src/shared/ui/toast.ts` module so an API change touches one file; fallback: our own region (`role="region"` landmark + polite live region) if the unstable API changes before M4 |

- **Not used:** shadcn/ui (its defaults would have to be removed anyway; the
  design forbids shipping them), Radix Primitives and Base UI (see below).
- **Icons:** Lucide (`lucide-react`), stroke 1.5 with `nonScalingStroke`, sizes
  12/16/20 ([02 §9](../design/02-design-system.md#9-icons)).
- **Forms:** shared zod schemas (client and server); React Hook Form with the
  zod resolver on complex client forms (policy form, mapping editor); simple
  forms use `useActionState`. Server returns field errors in a typed shape that
  maps onto RAC `FieldError`.
- **React Compiler:** enabled (`reactCompiler: true`) — compatible with Table v9.
- **i18n:** Czech and English UI with `next-intl` (its Next.js 16 and OpenNext
  compatibility is checked in M0; fallback: a typed dictionary module with
  `Intl` formatters) (no locale in the URL for `/app/**`; locale from the
  profile, cookie fallback); money and dates through `Intl` with the active
  locale; RAC receives the same locale through `I18nProvider`.

## Design review (2026-12-08)

Options compared against the requirements above (sources: RAC docs for
[GridList](https://react-aria.adobe.com/GridList),
[Virtualizer](https://react-aria.adobe.com/Virtualizer),
[DatePicker](https://react-aria.adobe.com/DatePicker),
[NumberField](https://react-aria.adobe.com/NumberField),
[Toast](https://react-aria.adobe.com/Toast);
[Base UI releases](https://base-ui.com/react/overview/releases)):

| | React Aria Components | Base UI 1.x | Radix Primitives |
|---|---|---|---|
| Locale-aware date picker (cs-CZ segments, Monday first) | yes (`DatePicker`, `@internationalized/date`) | **no date picker** | no date picker |
| Locale-aware number/money field | yes (`NumberField` + `Intl` options) | `Number Field` | no |
| Virtualised selectable list for the inbox | `GridList` + `Virtualizer` | no list/grid component | no |
| Toast | yes, but `UNSTABLE_` | stable | stable |
| Styling hooks | `data-*` attributes, works with Tailwind 4 variants | `data-*` | `data-*` |

RAC is the only set that covers Czech date/number input and an accessible
virtualised selection list without extra libraries; its one unstable piece
(Toast) is isolated behind a wrapper. Base UI (stable since 11 Dec 2025, v1.9.0
in Oct 2026) was the closest alternative and would need a separate date picker
and list implementation.

## Consequences

Good: one grid implementation for every table; virtualisation keeps the DOM at
~60 rows; compiler-friendly; one primitives library with strong keyboard and
screen-reader behaviour and real Czech locale support.

Bad: TanStack Table v9 is four months old — fewer examples. RAC is a larger
dependency than Radix-style primitives; the inbox and import routes must stay
within their JS budgets (architecture §11.1) — import RAC components
individually and check `size-limit`. Toast relies on an `UNSTABLE_` export
(wrapped).

## Fallback

TanStack Table 8.21 with `'use no memo'` on grid components and the compiler
still on elsewhere. If RAC `GridList` + `Virtualizer` cannot meet the inbox's
INP budget (select-all 1,000 + bulk action ≤ 100 ms), the inbox list moves to
TanStack Virtual with the same APG grid semantics as the book table, and RAC
stays for everything else.
