/**
 * Number and date formatting (02 §10). The UI language `en` formats as
 * `en-GB` — day before month — because a bare `en` resolves to `en-US`. Czech
 * business dates are shown in Prague time, and spaces inside a date are
 * non-breaking so a date never wraps.
 */

export type UiLocale = "cs" | "en";

const FORMAT_LOCALE: Record<UiLocale, string> = { cs: "cs-CZ", en: "en-GB" };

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
