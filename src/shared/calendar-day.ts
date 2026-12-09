/**
 * Calendar days as ISO `YYYY-MM-DD` strings (policy periods, deadlines).
 * "Today" is the day in Prague, whatever the server's or browser's zone, so
 * a deadline never moves by a day around midnight UTC.
 */

export type IsoDay = string;

export const ISO_DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function isIsoDay(value: string): boolean {
  return ISO_DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

export function todayInPrague(now: Date = new Date()): IsoDay {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** A Postgres `date` read through Prisma (UTC midnight) as an ISO day. */
export function dayOf(date: Date): IsoDay {
  return date.toISOString().slice(0, 10);
}

/** An ISO day as the UTC-midnight `Date` Prisma writes to a `date` column. */
export function dateOf(day: IsoDay): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: IsoDay, to: IsoDay): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Monday of the ISO week that contains `day`. */
export function weekStart(day: IsoDay): IsoDay {
  const date = dateOf(day);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return dayOf(date);
}
