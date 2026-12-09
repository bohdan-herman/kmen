import type { UiLocale } from "@/shared/format";
import { formatMoneyMinor } from "@/shared/format";

import type { Sentence } from "../explain";

export function intlLocale(locale: UiLocale): string {
  return locale === "cs" ? "cs-CZ" : "en-GB";
}

/** Formats a sentence's values: `…Minor` as money, `rate`/`score` as percentages. */
export function formatValues(sentence: Sentence, locale: UiLocale): Record<string, string | number> {
  const percent = new Intl.NumberFormat(intlLocale(locale), { style: "percent", maximumFractionDigits: 2 });
  return Object.fromEntries(
    Object.entries(sentence.values).map(([name, value]) => {
      if (typeof value === "number" && name.endsWith("Minor")) {
        return [name.slice(0, -"Minor".length), formatMoneyMinor(value, locale)];
      }
      if (typeof value === "number" && (name === "rate" || name === "score")) {
        return [name, percent.format(value)];
      }
      return [name, value];
    }),
  );
}
