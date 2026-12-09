"use client";

import { createContext, type ReactNode, use } from "react";

import { type AppLocale, DEFAULT_LOCALE } from "./locale";

const LocaleContext = createContext<AppLocale>(DEFAULT_LOCALE);

/**
 * The request's locale for client code outside an i18n provider: the root
 * error page wraps every route, so it must not pull next-intl into pages that
 * ship without it (ADR 0016).
 */
export function LocaleProvider({ locale, children }: { locale: AppLocale; children: ReactNode }) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useAppLocale(): AppLocale {
  return use(LocaleContext);
}
