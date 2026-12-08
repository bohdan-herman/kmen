export const LOCALES = ["cs", "en"] as const;
export type AppLocale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: AppLocale = "cs";

/** Set by the language switch; the profile's locale takes over once signed in (M1). */
export const LOCALE_COOKIE = "kmen-locale";

export function isAppLocale(value: string | undefined): value is AppLocale {
  return LOCALES.some((locale) => locale === value);
}

export function resolveLocale(cookieValue: string | undefined): AppLocale {
  return isAppLocale(cookieValue) ? cookieValue : DEFAULT_LOCALE;
}
