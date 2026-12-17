/**
 * Number and date formatting (02 §10). The UI language `en` formats as
 * `en-GB` — day before month — because a bare `en` resolves to `en-US`. Czech
 * business dates are shown in Prague time, and spaces inside a date are
 * non-breaking so a date never wraps.
 */

export type UiLocale = "cs" | "en";

/** The BCP 47 locale a UI language formats and parses numbers and dates with. */
export const FORMAT_LOCALE: Record<UiLocale, string> = { cs: "cs-CZ", en: "en-GB" };

const TIME_ZONE = "Europe/Prague";

const NBSP = " ";

/** `8. 12. 2026` (cs) · `8 Dec 2026` (en). */
export function formatDate(date: Date, locale: UiLocale): string {
  const options: Intl.DateTimeFormatOptions =
    locale === "cs"
      ? { day: "numeric", month: "numeric", year: "numeric", timeZone: TIME_ZONE }
      : { day: "numeric", month: "short", year: "numeric", timeZone: TIME_ZONE };
  return new Intl.DateTimeFormat(FORMAT_LOCALE[locale], options).format(date).replaceAll(" ", NBSP);
}

const MINUS = "\u2212";

/**
 * `2 184 310,40 Kč` (cs) · `CZK 2,184,310.40` (en): money is stored in haléře
 * (ADR 0010). Negative amounts carry the typographic minus U+2212 (02 §10),
 * not the hyphen Intl writes.
 */
export function formatMoneyMinor(minor: number, locale: UiLocale): string {
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], { style: "currency", currency: "CZK", currencyDisplay: locale === "cs" ? "symbol" : "code" })
    .formatToParts(minor / 100)
    .map((part) => (part.type === "minusSign" ? MINUS : part.value))
    .join("");
}

/** `1 412` (cs) · `1,412` (en). */
export function formatCount(value: number, locale: UiLocale): string {
  return new Intl.NumberFormat(FORMAT_LOCALE[locale]).format(value);
}

/** `96,9 %` (cs) · `96.9%` (en) for a share between 0 and 1; whole numbers without decimals. */
export function formatPercent(share: number, locale: UiLocale): string {
  const digits = Number.isInteger(share * 100) ? 0 : 1;
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], { style: "percent", minimumFractionDigits: digits, maximumFractionDigits: 1 }).format(share);
}

/** `ledna 2019` (cs, genitive — inside a sentence: „od ledna 2019“, 02 §10) · `January 2026` (en). */
export function formatMonthInSentence(month: string, locale: UiLocale): string {
  if (locale === "en") {
    return formatMonth(month, locale);
  }
  const date = new Date(`${month}-01T00:00:00.000Z`);
  return `${CS_MONTHS_GENITIVE[date.getUTCMonth()] ?? ""}${NBSP}${date.getUTCFullYear()}`;
}

/** `15,0 MB` (cs) · `15.0 MB` (en); decimal megabytes, as file managers show them. */
export function formatFileSize(bytes: number, locale: UiLocale): string {
  if (bytes < 1_000_000) {
    return `${new Intl.NumberFormat(FORMAT_LOCALE[locale], { maximumFractionDigits: 0 }).format(Math.max(1, Math.round(bytes / 1_000)))}${NBSP}kB`;
  }
  return `${new Intl.NumberFormat(FORMAT_LOCALE[locale], { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(bytes / 1_000_000)}${NBSP}MB`;
}

/** `listopad 2026` (cs, nominative — the standalone name) · `November 2026` (en) for a `YYYY-MM` month. */
export function formatMonth(month: string, locale: UiLocale): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  if (locale === "cs") {
    return `${CS_MONTHS[date.getUTCMonth()] ?? ""}${NBSP}${date.getUTCFullYear()}`;
  }
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

/** `čer 26` / `Jun 26`: the library grid's column heads. */
export function formatMonthShort(month: string, locale: UiLocale): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  const name = locale === "cs" ? (CS_MONTHS_SHORT[date.getUTCMonth()] ?? "") : new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(date);
  return `${name}${NBSP}${String(date.getUTCFullYear()).slice(2)}`;
}

const CS_MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const CS_MONTHS_GENITIVE = ["ledna", "února", "března", "dubna", "května", "června", "července", "srpna", "září", "října", "listopadu", "prosince"];
const CS_MONTHS_SHORT = ["led", "úno", "bře", "dub", "kvě", "čer", "čvc", "srp", "zář", "říj", "lis", "pro"];

