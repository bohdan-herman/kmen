/**
 * Czech calendar arithmetic for legal deadlines (ADR 0013, docs/04 §2).
 * Dates are ISO `YYYY-MM-DD` calendar days computed in UTC, so no time zone
 * or daylight-saving change can move them. The numbers of weeks and working
 * days come from `legal_rules` and the organisation, never from here.
 */

const DAY_MS = 86_400_000;

function toUtc(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return fromUtc(toUtc(day) + days * DAY_MS);
}

/** Easter Sunday of `year` (Gregorian; anonymous algorithm of Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Fixed Czech public holidays (zákon č. 245/2000 Sb.) as `MM-DD`. */
const FIXED_HOLIDAYS = ["01-01", "05-01", "05-08", "07-05", "07-06", "09-28", "10-28", "11-17", "12-24", "12-25", "12-26"] as const;

/** Public holidays of `year`: the fixed ones, Easter Monday, and Good Friday since 2016. */
export function czechHolidays(year: number): ReadonlySet<string> {
  const easter = easterSunday(year);
  const days = FIXED_HOLIDAYS.map((monthDay) => `${String(year).padStart(4, "0")}-${monthDay}`);
  days.push(addDays(easter, 1));
  if (year >= 2016) {
    days.push(addDays(easter, -2));
  }
  return new Set(days);
}

export function isWorkingDay(day: string): boolean {
  const weekday = new Date(toUtc(day)).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !czechHolidays(Number(day.slice(0, 4))).has(day);
}

/** The working day `count` working days before `day` (count ≥ 1). */
export function workingDaysBefore(day: string, count: number): string {
  let current = day;
  let left = count;
  while (left > 0) {
    current = addDays(current, -1);
    if (isWorkingDay(current)) {
      left -= 1;
    }
  }
  return current;
}

/**
 * Last day a notice can reach the insurer (§ 2807 / § 2803(2) OZ): the same
 * weekday `noticeWeeks` weeks before the end of the insurance period.
 */
export function noticeDeadline(periodEnd: string, noticeWeeks: number): string {
  return addDays(periodEnd, -7 * noticeWeeks);
}

/**
 * The recommended send-by date: `workingDays` Czech working days before the
 * deadline, so a registered letter still arrives in time. Always a working
 * day strictly before the deadline.
 */
export function sendByDate(deadline: string, workingDays: number): string {
  return workingDaysBefore(deadline, workingDays);
}
