/**
 * CSV for spreadsheets (T-OUT-02): every field quoted, quotes doubled, and a
 * field that a spreadsheet would read as a formula (`= + - @` or their
 * full-width forms, tab, CR, also after leading whitespace that an importer
 * may trim, SEC-21) prefixed with `'` so it stays text. Czech Excel expects `;` and a UTF-8
 * BOM. Numbers are passed as already formatted strings, so a negative
 * amount (`-318,40`) is not mistaken for a formula: amounts go through
 * `csvAmount`, which is never prefixed.
 */

const FORMULA_START = /^[\t\r]|^\s*[=+\-@＝＋－＠]/;

export type CsvCell = string | { amount: string } | null;

function field(cell: CsvCell): string {
  if (cell === null) {
    return '""';
  }
  const text = typeof cell === "string" ? (FORMULA_START.test(cell) ? `'${cell}` : cell) : cell.amount;
  return `"${text.replaceAll('"', '""')}"`;
}

/** A money cell: digits, one comma, an optional leading minus — anything else is refused. */
export function csvAmount(formatted: string): { amount: string } {
  if (!/^-?\d+(,\d{2})?$/.test(formatted)) {
    throw new Error("csvAmount expects a plain decimal like -318,40");
  }
  return { amount: formatted };
}

/** `minor` haléře as `-318,40` (no grouping, no currency: spreadsheets parse it as a number). */
export function minorToCsv(minor: number): { amount: string } {
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(minor);
  return csvAmount(`${sign}${Math.floor(absolute / 100)},${String(absolute % 100).padStart(2, "0")}`);
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(field).join(";"));
  return `﻿${lines.join("\r\n")}\r\n`;
}
