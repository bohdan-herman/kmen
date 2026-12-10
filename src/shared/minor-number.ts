/**
 * Money in DTOs is a `number` of haléře (architecture §9); the database keeps
 * `bigint`. Every amount Kmen stores is below 10^11 haléřů (check
 * constraints), far inside the safe-integer range — the assertion catches a
 * broken invariant instead of rounding silently.
 */
export function minorToNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError("amount outside the safe integer range");
  }
  return result;
}

/**
 * A crown amount as people type it in Czech or English (`4 812,50`,
 * `4812.5`, `4 812`) → haléře, or null when it is not a plain amount with at
 * most two decimals. Spaces (also non-breaking) group thousands; one comma
 * or dot is the decimal separator.
 */
export function parseCrownsToMinor(text: string): number | null {
  const compact = text.replace(/[\s  ]/g, "").replace(/(Kč|CZK)$/i, "");
  const match = /^(\d{1,12})(?:[,.](\d{1,2}))?$/.exec(compact);
  if (match === null) {
    return null;
  }
  const [, whole = "0", fraction = ""] = match;
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
