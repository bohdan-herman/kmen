import { columnVisibilityFeature, createColumnHelper, rowSelectionFeature, tableFeatures } from "@tanstack/react-table";

import { BOOK_COLUMNS, type BookColumn, type BookSort } from "../schemas";
import type { PolicyRowDto } from "../server/query";

/**
 * The book's column model (ADR 0014): TanStack Table owns which columns are
 * visible and which rows are selected; the server owns sorting and
 * filtering. Widths are Tailwind spacing classes, not inline styles — the
 * server HTML may not carry `style` attributes (CSP, ADR 0015).
 */

export const BOOK_FEATURES = tableFeatures({ columnVisibilityFeature, rowSelectionFeature });

const helper = createColumnHelper<typeof BOOK_FEATURES, PolicyRowDto>();

export type ColumnId = "number" | BookColumn;

export interface ColumnMeta {
  /** Width and alignment classes of header and cells. */
  className: string;
  numeric: boolean;
  /** The server sort this header toggles, if any. */
  sort: BookSort | null;
}

/**
 * Below 1440 px (the review's widest desktop, `min-[90rem]`) the grid is
 * dense: the insurer by its code only, the client capped, and *Odeslat do*
 * folded into the *Výpověď do* cell as a second line; below 1024 px product
 * and advisor step aside too (04 §7, M9 re-check M11). From 1440 px every
 * column has its own cell.
 */
export const COLUMN_META: Readonly<Record<ColumnId, ColumnMeta>> = {
  number: { className: "w-36 min-w-36 min-[90rem]:w-40 min-[90rem]:min-w-40", numeric: false, sort: "number" },
  client: { className: "w-44 max-w-44 min-w-40 min-[90rem]:w-56 min-[90rem]:max-w-none min-[90rem]:min-w-48", numeric: false, sort: null },
  insurer: { className: "w-14 max-w-14 min-w-14 min-[90rem]:w-36 min-[90rem]:max-w-36 min-[90rem]:min-w-32", numeric: false, sort: null },
  product: { className: "hidden w-40 max-w-40 min-w-36 lg:table-cell", numeric: false, sort: null },
  advisor: { className: "hidden w-36 max-w-36 min-w-32 lg:table-cell", numeric: false, sort: null },
  premium: { className: "w-32 min-w-32 min-[90rem]:w-36", numeric: true, sort: "premium" },
  notice: { className: "w-28 min-w-28", numeric: true, sort: "notice" },
  sendBy: { className: "hidden w-28 min-w-28 min-[90rem]:table-cell", numeric: true, sort: null },
  status: { className: "w-28 min-w-24", numeric: false, sort: null },
};

/** Column definitions: ids only — cells are rendered by `BookCell`, which knows inline editing. */
export const BOOK_COLUMN_DEFS = helper.columns([
  helper.accessor("policyNumber", { id: "number", enableHiding: false }),
  ...BOOK_COLUMNS.map((id) => helper.display({ id })),
]);

/** Visible by default; `status` appears when ended policies are shown. */
export const DEFAULT_COLUMNS: readonly BookColumn[] = ["client", "insurer", "product", "advisor", "premium", "notice", "sendBy"];

export function visibilityState(columns: readonly BookColumn[]): Record<string, boolean> {
  return Object.fromEntries(BOOK_COLUMNS.map((id) => [id, columns.includes(id)]));
}
