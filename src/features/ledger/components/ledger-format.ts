import type { UiLocale } from "@/shared/format";

/**
 * Ledger-specific formatting on top of `@/shared/format` (02 §10): splits in
 * basis points as percentages, matched shares with one decimal, and the
 * close time in Prague.
 */

const FORMAT_LOCALE: Record<UiLocale, string> = { cs: "cs-CZ", en: "en-GB" };

/** `60 %` · `55,5 %` (cs) — `6000` bp → 60 %. */
export function formatSplit(splitBp: number, locale: UiLocale): string {
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], { style: "percent", maximumFractionDigits: 2 }).format(splitBp / 10_000);
}

/** `96,9 %`; an empty period has no share. */
export function formatShare(part: number, whole: number, locale: UiLocale): string | null {
  if (whole === 0) {
    return null;
  }
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(part / whole);
}

/** `16:40` in Prague. */
export function formatTime(date: Date, locale: UiLocale): string {
  return new Intl.DateTimeFormat(FORMAT_LOCALE[locale], { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Prague" }).format(date);
}

/** `Listopad 2026` at the start of a sentence. */
export function capitalise(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}
