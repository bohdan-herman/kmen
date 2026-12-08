# ADR 0014 — Data grid and UI primitives

- Status: proposed (design-director may refine the primitives choice)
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

## Decision

- **Grid:** TanStack Table v9 (column model, sizing, visibility, row selection)
  + TanStack Virtual (rows; columns only on the statement-lines view). Server
  owns sort/filter/pagination: the table is `manualSorting`, `manualFiltering`,
  with an infinite keyset loader (100 rows per page) and a total count query run
  separately and cached per filter for 30 s in memory on the client.
- **Accessibility:** the grid follows the WAI-ARIA APG grid pattern (roving
  focus, `aria-rowcount`/`aria-rowindex` for virtualised rows, Space toggles
  selection, Shift+click range); bulk-action bar announced via a live region.
- **Primitives:** React Aria Components for overlays, menus, combobox, date
  picker, dialogs and toasts (strong keyboard and screen-reader behaviour);
  styled only with tokens from `src/styles/tokens.css`. The design-director may
  replace this with another headless set in their ADR before M1 UI work starts.
- **Forms:** shared zod schemas (client and server); React Hook Form with the
  zod resolver on complex client forms (policy form, mapping editor); simple
  forms use `useActionState`. Server returns field errors in a typed shape.
- **React Compiler:** enabled (`reactCompiler: true`) — compatible with Table v9.
- **i18n:** Czech and English UI with `next-intl` (its Next.js 16 and OpenNext
  compatibility is checked in M0; fallback: a typed dictionary module with
  `Intl` formatters) (no locale in the URL for
  `/app/**`; locale from the profile, cookie fallback); money and dates through
  `Intl` with the active locale.

## Consequences

Good: one grid implementation for every table; virtualisation keeps the DOM at
~60 rows; compiler-friendly.

Bad: TanStack Table v9 is four months old — fewer examples.

## Fallback

TanStack Table 8.21 with `'use no memo'` on grid components and the compiler
still on elsewhere.
