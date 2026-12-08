import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { type AppLocale, LOCALE_COOKIE, resolveLocale } from "./locale";
import cs from "./messages/cs.json";
import en from "./messages/en.json";

// Czech is the source of truth; the type check fails if English misses a key.
const MESSAGES = { cs, en } satisfies Record<AppLocale, typeof cs>;

export default getRequestConfig(async () => {
  const locale = resolveLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  // Dates and deadlines are Czech business dates, whatever the server's zone.
  return { locale, messages: MESSAGES[locale], timeZone: "Europe/Prague" };
});
