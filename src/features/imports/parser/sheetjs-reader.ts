import { type CellObject, read } from "xlsx";

import { MAX_CELL_CHARS } from "@/features/imports/schemas";

import { type CellValue, FORMULA_COLUMNS, type MergeRange, type SheetData, type SheetReader } from "./types";

function cellValue(cell: CellObject | undefined): CellValue {
  if (cell === undefined) {
    return null;
  }
  switch (cell.t) {
    case "s": {
      const text = String(cell.v ?? "");
      return text.trim() === "" ? null : text.slice(0, MAX_CELL_CHARS);
    }
    case "n":
      return typeof cell.v === "number" && Number.isFinite(cell.v) ? cell.v : null;
    case "b":
      return typeof cell.v === "boolean" ? cell.v : null;
    // Errors (#N/A…) and stubs carry no value; dates are never produced (cellDates: false).
    case "e":
    case "z":
    case "d":
      return null;
  }
}

/**
 * XLSX through SheetJS CE 0.20.3 (ADR 0008, T-IN-11): dense sheets, values
 * only — formulas are noted as a fact, never read or evaluated (T-IN-12);
 * dates stay Excel serials (no time-zone guessing); styles, HTML and number
 * formats are not parsed. `sheetRows` stops reading past the row limit.
 */
export const readXlsx: SheetReader = (bytes, maxRows) => {
  const workbook = read(bytes, {
    type: "array",
    dense: true,
    cellFormula: true,
    cellHTML: false,
    cellText: false,
    cellNF: false,
    cellStyles: false,
    cellDates: false,
    sheetRows: maxRows,
  });
  return workbook.SheetNames.map((name): SheetData => {
    const sheet = workbook.Sheets[name];
    const data = sheet?.["!data"] ?? [];
    const formulaCells = new Set<number>();
    // Dense rows are sparse arrays; Array.from turns holes into empty cells.
    const rows = Array.from(data, (row, r) =>
      Array.from(row ?? [], (cell: CellObject | undefined, c) => {
        if (cell?.f !== undefined) {
          formulaCells.add(r * FORMULA_COLUMNS + c);
        }
        return cellValue(cell);
      }),
    );
    const merges: MergeRange[] = (sheet?.["!merges"] ?? []).map(({ s, e }) => ({ s: { r: s.r, c: s.c }, e: { r: e.r, c: e.c } }));
    return { name, rows, merges, formulaCells };
  });
};
