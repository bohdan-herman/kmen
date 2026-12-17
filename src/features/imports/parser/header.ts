import { cellText } from "./values";
import { headerScore } from "./synonyms";
import type { CellValue, HeaderPosition, SheetData } from "./types";

/** Header rows are looked for in the first rows only (title and address blocks come first). */
export const HEADER_SCAN_ROWS = 30;

function rowText(row: readonly CellValue[] | undefined): string[] {
  return (row ?? []).map((cell) => cellText(cell));
}

/**
 * Row `index` (0-based) with merged cells filled across: a label merged over
 * several columns (`Smlouva` over `Číslo` + `Pojistník`) applies to each.
 */
function filledRow(sheet: SheetData, index: number): string[] {
  const row = rowText(sheet.rows[index]);
  for (const merge of sheet.merges) {
    if (merge.s.r > index || merge.e.r < index || merge.s.c === merge.e.c) {
      continue;
    }
    const value = cellText(sheet.rows[merge.s.r]?.[merge.s.c] ?? null);
    for (let c = merge.s.c; c <= merge.e.c; c += 1) {
      if ((row[c] ?? "") === "") {
        row[c] = value;
      }
    }
  }
  return row;
}

/**
 * Column labels of a header at `position`: one row as it is, or two rows as
 * `group / label` (`Smlouva / Číslo`). A label merged down over both rows, or
 * a group without a sub-label, stays one word.
 */
export function headerLabels(sheet: SheetData, position: HeaderPosition): string[] {
  const top = filledRow(sheet, position.row - 1);
  if (position.rows === 1) {
    return top;
  }
  const bottom = filledRow(sheet, position.row);
  const width = Math.max(top.length, bottom.length);
  return Array.from({ length: width }, (_, c) => {
    const group = top[c] ?? "";
    const label = bottom[c] ?? "";
    if (group === "" || label === "" || group === label) {
      return group === "" ? label : group;
    }
    return `${group} / ${label}`;
  });
}

/**
 * Finds the header of an unknown layout: the row in the first 30 whose
 * labels name the most fields (at least two), as one row or with the row
 * below as sub-labels (only when the row itself has labels).
 */
export function locateHeader(sheet: SheetData): HeaderPosition | null {
  let best: { position: HeaderPosition; score: number } | null = null;
  const last = Math.min(sheet.rows.length, HEADER_SCAN_ROWS);
  for (let row = 1; row <= last; row += 1) {
    for (const rows of [1, 2] as const) {
      // A two-row header needs a group row: an empty row above the labels is a gap, not a header.
      if (rows === 2 && (row >= sheet.rows.length || filledRow(sheet, row - 1).every((cell) => cell === ""))) {
        continue;
      }
      const position = { row, rows };
      const score = headerScore(headerLabels(sheet, position));
      if (score >= 2 && (best === null || score > best.score)) {
        best = { position, score };
      }
    }
  }
  return best?.position ?? null;
}

/** Fewest filled text cells for a row to pass as a header nobody named. */
const GUESS_MIN_LABELS = 3;

/**
 * The header of a layout whose labels no synonym knows (04-screens §4.1):
 * the first row in the first 30 with at least three filled cells, all text.
 * The mapper shows it and lets the user pick another row.
 */
export function guessHeader(sheet: SheetData): HeaderPosition | null {
  const last = Math.min(sheet.rows.length, HEADER_SCAN_ROWS);
  for (let index = 0; index < last; index += 1) {
    const cells = (sheet.rows[index] ?? []).filter((cell) => cellText(cell) !== "");
    if (cells.length >= GUESS_MIN_LABELS && cells.every((cell) => typeof cell === "string")) {
      return { row: index + 1, rows: 1 };
    }
  }
  return null;
}
