import Papa from "papaparse";

import { MAX_CELL_CHARS } from "@/features/imports/schemas";

import type { CellValue, SheetData } from "./types";

/** The one sheet a CSV file has. */
export const CSV_SHEET = "CSV";

const GUESSABLE_DELIMITERS = [";", ",", "\t"];
const GUESS_ROWS = 20;

export interface CsvSheet {
  sheet: SheetData;
  /** The delimiter used: the requested one, or Papa Parse's guess. */
  delimiter: string;
}

/**
 * Papa Parse's guess over the first rows, blank lines left out: a blank
 * separator line among them (one field whatever the delimiter) would make
 * `;` look inconsistent and the decimal commas of `1 301,51 Kč` win.
 */
function guessDelimiter(text: string): string {
  return Papa.parse<string[]>(text, { delimiter: "", delimitersToGuess: GUESSABLE_DELIMITERS, skipEmptyLines: "greedy", preview: GUESS_ROWS }).meta.delimiter;
}

/**
 * CSV through Papa Parse ≥ 5.7.1, called directly (its own `worker: true`
 * would be a no-op inside our worker and need `worker-src blob:`). Text is
 * decoded by us (decode.ts) before it gets here; numbers stay text so the
 * layout's decimal separator decides what they mean. Reads at most
 * `maxRows` rows, so the caller can tell a file that is too long.
 */
export function readCsv(text: string, delimiter: string | undefined, maxRows: number): CsvSheet {
  const result = Papa.parse<string[]>(text, {
    delimiter: delimiter ?? guessDelimiter(text),
    header: false,
    dynamicTyping: false,
    skipEmptyLines: false,
    preview: maxRows,
  });
  const rows = result.data.map((row) =>
    row.map((cell): CellValue => {
      const value = cell.length > MAX_CELL_CHARS ? cell.slice(0, MAX_CELL_CHARS) : cell;
      return value.trim() === "" ? null : value;
    }),
  );
  return { sheet: { name: CSV_SHEET, rows, merges: [], formulaCells: new Set() }, delimiter: result.meta.delimiter };
}
