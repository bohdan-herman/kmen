import { AMOUNT_LIMIT_MINOR, type DateFormat } from "@/features/imports/schemas";

import type { CellValue } from "./types";

/**
 * Czech statement values (ADR 0008): amounts like `1 234,50`, `1.234,50`,
 * `1234.50`, `(1 234,50)`, `1 234,50-`, `1 234,50 Kč`; dates like `1.2.2026`,
 * `01.02.26`, `2026-02-01` or Excel serials. Money becomes whole haléře,
 * rounded half away from zero — never through floating-point arithmetic.
 */

export type Parsed<T> = { ok: true; value: T } | { ok: false; code: "invalid" | "out_of_range" };

/** The text of a cell as a person reads it in the file. */
export function cellText(value: CellValue): string {
  if (value === null) {
    return "";
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)));
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  return value.trim();
}

export function isEmptyCell(value: CellValue): boolean {
  return value === null || (typeof value === "string" && value.trim() === "");
}

const SPACES = /[\s  ']/g;
const CURRENCY = /(kč|czk)\.?$/i;
const DIGITS = /^(\d+)(?:\.(\d+))?$/;

/** `"412,5"` with decimal `,` → 41250. Undefined when the text is not a plain decimal number. */
export function decimalToMinor(text: string, decimal: "," | "."): number | undefined {
  let body = text.trim().replace(CURRENCY, "").trim();
  let negative = false;
  if (body.startsWith("(") && body.endsWith(")")) {
    negative = true;
    body = body.slice(1, -1).trim();
  }
  if (body.endsWith("-")) {
    negative = !negative;
    body = body.slice(0, -1).trim();
  }
  if (body.startsWith("-") || body.startsWith("−")) {
    negative = !negative;
    body = body.slice(1).trim();
  } else if (body.startsWith("+")) {
    body = body.slice(1).trim();
  }
  body = body.replace(SPACES, "");
  body = decimal === "," ? body.replaceAll(".", "").replace(",", ".") : body.replaceAll(",", "");
  const match = DIGITS.exec(body);
  if (match === null) {
    return undefined;
  }
  const whole = match[1] ?? "0";
  const fraction = (match[2] ?? "").padEnd(3, "0");
  if (whole.length > 13) {
    return Number.POSITIVE_INFINITY;
  }
  // Half away from zero on the third decimal: 1,005 → 1,01; −1,005 → −1,01.
  const minor = Number(whole) * 100 + Number(fraction.slice(0, 2)) + (Number(fraction[2]) >= 5 ? 1 : 0);
  return negative && minor !== 0 ? -minor : minor;
}

/** An amount cell in haléře; `null` when the cell is empty. */
export function parseAmount(value: CellValue, decimal: "," | "."): Parsed<number> | null {
  if (isEmptyCell(value)) {
    return null;
  }
  let minor: number | undefined;
  if (typeof value === "number") {
    // Excel stores binary doubles: 1.005 is 1.00499…; six decimals restore what was typed.
    minor = Number.isFinite(value) ? decimalToMinor(value.toFixed(6), ".") : undefined;
  } else if (typeof value === "string") {
    minor = decimalToMinor(value, decimal);
  }
  if (minor === undefined) {
    return { ok: false, code: "invalid" };
  }
  if (!Number.isFinite(minor) || Math.abs(minor) >= AMOUNT_LIMIT_MINOR) {
    return { ok: false, code: "out_of_range" };
  }
  return { ok: true, value: minor };
}

const MIN_YEAR = 1990;
const MAX_YEAR = 2100;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function daysIn(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return month === 2 && leap ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0);
}

/** Arithmetic only, no Date object: it runs for every date cell of a 50,000-row statement. */
function isoDate(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return undefined;
  }
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) {
    return undefined;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Excel's day 0 is 1899-12-30 (the 1900 leap-year bug makes this right from March 1900). */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

export function excelSerialToIso(serial: number): string | undefined {
  if (!Number.isFinite(serial)) {
    return undefined;
  }
  const date = new Date(EXCEL_EPOCH_MS + Math.floor(serial) * DAY_MS);
  return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

const DAY_MONTH_YEAR = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{2}|\d{4})$/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A date cell as `YYYY-MM-DD`; `null` when the cell is empty. */
export function parseDate(value: CellValue, format: DateFormat): Parsed<string> | null {
  if (isEmptyCell(value)) {
    return null;
  }
  if (typeof value === "number") {
    const iso = excelSerialToIso(value);
    return iso === undefined ? { ok: false, code: "invalid" } : { ok: true, value: iso };
  }
  const text = String(value).trim();
  let iso: string | undefined;
  if (format === "yyyy-mm-dd") {
    const match = ISO.exec(text);
    iso = match === null ? undefined : isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  } else {
    const match = DAY_MONTH_YEAR.exec(text);
    const year = match?.[3];
    if (match !== null && year !== undefined && (format === "d.m.yy" ? year.length === 2 : year.length === 4)) {
      iso = isoDate(year.length === 2 ? 2000 + Number(year) : Number(year), Number(match[2]), Number(match[1]));
    }
  }
  return iso === undefined ? { ok: false, code: "invalid" } : { ok: true, value: iso };
}

const MONTH_SLASH_YEAR = /^(\d{1,2})\s*\/\s*(\d{4})$/;
const YEAR_DASH_MONTH = /^(\d{4})-(\d{1,2})$/;

/** A statement-period cell (`02/2026`, `2026-02` or a date) as the first day of that month. */
export function parsePeriod(value: CellValue): Parsed<string> | null {
  if (isEmptyCell(value)) {
    return null;
  }
  if (typeof value === "number") {
    const iso = excelSerialToIso(value);
    return iso === undefined ? { ok: false, code: "invalid" } : { ok: true, value: `${iso.slice(0, 7)}-01` };
  }
  const text = String(value).trim();
  const slash = MONTH_SLASH_YEAR.exec(text);
  const dash = YEAR_DASH_MONTH.exec(text);
  const iso = slash !== null ? isoDate(Number(slash[2]), Number(slash[1]), 1) : dash !== null ? isoDate(Number(dash[1]), Number(dash[2]), 1) : undefined;
  return iso === undefined ? { ok: false, code: "invalid" } : { ok: true, value: iso };
}

/** A whole number of months (0–600); `null` when empty. */
export function parseMonths(value: CellValue): Parsed<number> | null {
  if (isEmptyCell(value)) {
    return null;
  }
  const number = typeof value === "number" ? value : /^\d{1,3}$/.test(String(value).trim()) ? Number(String(value).trim()) : Number.NaN;
  if (!Number.isInteger(number)) {
    return { ok: false, code: "invalid" };
  }
  return number >= 0 && number <= 600 ? { ok: true, value: number } : { ok: false, code: "out_of_range" };
}
