/**
 * Statement months as `YYYY-MM` strings (URLs, DTOs) and as the first day of
 * the month at UTC midnight (Postgres `date` through Prisma).
 */
export type IsoMonth = `${number}-${number}`;

const ISO_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isIsoMonth(value: string): value is IsoMonth {
  return ISO_MONTH.test(value);
}

export function monthStart(month: IsoMonth): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}

export function monthOf(date: Date): IsoMonth {
  return date.toISOString().slice(0, 7) as IsoMonth;
}

export function addMonths(month: IsoMonth, delta: number): IsoMonth {
  const date = monthStart(month);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return monthOf(date);
}

/** Statements arrive in the first days of a month for the month before: that is the default. */
export function defaultStatementMonth(now: Date): IsoMonth {
  return addMonths(monthOf(now), -1);
}

/** `count` months ending with `last`, oldest first. */
export function monthsEndingWith(last: IsoMonth, count: number): IsoMonth[] {
  return Array.from({ length: count }, (_, index) => addMonths(last, index - count + 1));
}
