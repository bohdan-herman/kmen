import "server-only";

import { getLocale, getMessages } from "next-intl/server";
import type { Messages } from "next-intl";

import type { AppLocale } from "./locale";

/** The request's locale and messages, for building client copy (src/shared/i18n/copy.ts). */
export interface IntlSource {
  locale: AppLocale;
  messages: Messages;
}

export async function requestIntl(): Promise<IntlSource> {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return { locale, messages };
}

/** `{name}` placeholders for a client to fill at runtime. */
export function placeholders<const Names extends readonly string[]>(...names: Names): Record<Names[number], string> {
  return Object.fromEntries(names.map((name) => [name, `{${name}}`])) as Record<Names[number], string>;
}

/** Copy for each count from 0 to `max`, for `counted()`. */
export function perCount(max: number, render: (count: number) => string): string[] {
  return Array.from({ length: max + 1 }, (_, count) => render(count));
}
