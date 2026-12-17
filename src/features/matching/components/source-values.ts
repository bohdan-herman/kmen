import { formatDate, formatMoneyMinor, type UiLocale } from "@/shared/format";

/**
 * The cells of a statement line as the user should read them (04 §6, M9
 * review M2): a cell is shown as parsed only when it can be recognised
 * with certainty from the values the server parsed for the line —
 *
 * - the line's amount, and its premium base: a number equal to it;
 * - its date: an Excel serial number for that day; without a parsed date,
 *   a serial whose day falls within a year of the statement month (and is
 *   not the policy number).
 *
 * Every other cell stays as written. The raw text is always kept so the
 * view can show it beneath in mono.
 */

export interface SourceValue {
  label: string;
  /** The value as parsed, or `null` when the cell is shown as written. */
  parsed: string | null;
  raw: string;
}

interface Known {
  amountMinor: number | null;
  /** The parsed line date, `YYYY-MM-DD`, when the server has it. */
  lineDate?: string | null;
  premiumBaseMinor?: number | null;
  /** The statement month, `YYYY-MM`. */
  period: string;
  policyNumber: string | null;
}

const NUMBER = /^-?\d+(?:[.,]\d+)?$/;
const SERIAL = /^\d{5}$/;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;
const YEAR_MS = 366 * DAY_MS;

function asMinor(raw: string): number | null {
  const text = raw.replace(/[\s  ]/g, "").replace("−", "-");
  if (!NUMBER.test(text)) {
    return null;
  }
  return Math.round(Number(text.replace(",", ".")) * 100);
}

function serialDate(raw: string, known: Known): Date | null {
  if (!SERIAL.test(raw)) {
    return null;
  }
  const date = new Date(EXCEL_EPOCH_MS + Number(raw) * DAY_MS);
  if (known.lineDate !== undefined && known.lineDate !== null) {
    return date.toISOString().slice(0, 10) === known.lineDate ? date : null;
  }
  const month = Date.parse(`${known.period}-01T00:00:00Z`);
  return Math.abs(date.getTime() - month) <= YEAR_MS ? date : null;
}

export function sourceValues(raw: Record<string, string>, known: Known, locale: UiLocale): SourceValue[] {
  return Object.entries(raw).map(([label, value]) => {
    const text = value.trim();
    const minor = asMinor(text);
    if (known.amountMinor !== null && minor === known.amountMinor) {
      return { label, parsed: formatMoneyMinor(known.amountMinor, locale), raw: value };
    }
    if (known.premiumBaseMinor !== undefined && known.premiumBaseMinor !== null && minor === known.premiumBaseMinor) {
      return { label, parsed: formatMoneyMinor(known.premiumBaseMinor, locale), raw: value };
    }
    const date = text === known.policyNumber ? null : serialDate(text, known);
    return { label, parsed: date === null ? null : formatDate(date, locale), raw: value };
  });
}
