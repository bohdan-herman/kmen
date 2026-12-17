/**
 * Shape-preserving masking of statement samples before they leave the tab
 * (ADR 0012, T-AI-02). Letters become `A`/`a`, digits `9`; punctuation and
 * spacing stay, so the model still sees the format of a column
 * (`Novák Jan` → `Aaaaa Aaa`, `LP-0012345/2` → `AA-9999999/9`).
 * Amounts with decimals and dates stay as they are: they identify a format,
 * not a person. Isomorphic: the browser masks, the server re-checks.
 */

/** `1 234,50`, `-1.234,50`, `812400.00`: a sign, digits with separators, two decimals. */
const AMOUNT = /^[-−+]?\d[\d .  ,]*[.,]\d{2}(?: ?(?:Kč|CZK))?$/u;
/** `4.11.2026`, `04.11.26`, `2026-11-04`, `11/2026`. */
const DATE = /^(?:\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{4}|\d{4}-\d{2})$/;

export function keepsShape(cell: string): boolean {
  const value = cell.trim();
  return AMOUNT.test(value) || DATE.test(value);
}

export function maskCell(cell: string): string {
  if (keepsShape(cell)) {
    return cell.trim();
  }
  // One pass: a second `\p{L}` pass would turn the `A`s of the first into `a`.
  return cell.trim().replace(/\p{N}|\p{L}/gu, (char) => (/\p{N}/u.test(char) ? "9" : /\p{Lu}/u.test(char) ? "A" : "a"));
}

/**
 * True when a cell carries no text beyond the mask alphabet: after removing
 * kept amounts and dates, the only letters are `A` and `a` and the only
 * digits are `9`. The server refuses a payload with any other cell.
 */
export function isMasked(cell: string): boolean {
  if (keepsShape(cell)) {
    return true;
  }
  return !/[\p{L}\p{N}]/u.test(cell.replace(/[Aa9]/g, ""));
}
