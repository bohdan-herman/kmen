import { addDays } from "@/features/legal/dates";
import { daysBetween, weekStart } from "@/shared/calendar-day";

/**
 * Grouping of the deadlines list (04-screens §10, isomorphic): overdue first,
 * then this week day by day, next week, later; missed, snoozed and done in
 * quiet sections at the bottom. A snooze that has run out is open again.
 * A renewal notice is overdue only between its send-by date and the day the
 * notice must arrive; after that it can no longer stop the renewal, so it is
 * *missed* — listed quietly and never counted as overdue (product decision
 * of the design re-check, R2).
 */

export interface Groupable {
  key: string;
  dueOn: string;
  status: "open" | "done" | "snoozed" | "dismissed";
  snoozedUntil: string | null;
  kind?: string;
  /** Renewals: the day the notice must arrive by. */
  noticeDeadline?: string | null;
}

export interface DeadlineSections<T extends Groupable> {
  overdue: T[];
  /** This week (Monday–Sunday of today), one entry per day with items, in date order. */
  thisWeek: { day: string; items: T[] }[];
  nextWeek: T[];
  later: T[];
  /** Renewal notices that can no longer arrive in time (R2). */
  missed: T[];
  snoozed: T[];
  done: T[];
  /** The first open item after this week, for "Tento týden nic. Nejbližší: …". */
  nearest: T | null;
}

export function effectiveStatus(item: Groupable, today: string): "open" | "done" | "snoozed" | "dismissed" {
  if (item.status === "snoozed" && (item.snoozedUntil === null || item.snoozedUntil <= today)) {
    return "open";
  }
  return item.status;
}

/** An open renewal whose notice can no longer arrive before the period ends. */
export function isMissed(item: Groupable, today: string): boolean {
  return item.kind === "renewal_notice" && item.noticeDeadline != null && item.noticeDeadline < today;
}

export function groupDeadlines<T extends Groupable>(items: readonly T[], today: string): DeadlineSections<T> {
  const monday = weekStart(today);
  const nextMonday = addDays(monday, 7);
  const afterNext = addDays(monday, 14);
  const byDue = items.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.key.localeCompare(b.key));
  const sections: DeadlineSections<T> = { overdue: [], thisWeek: [], nextWeek: [], later: [], missed: [], snoozed: [], done: [], nearest: null };
  for (const item of byDue) {
    const status = effectiveStatus(item, today);
    if (status === "dismissed") {
      continue;
    }
    if (status === "done") {
      sections.done.push(item);
    } else if (status === "snoozed") {
      sections.snoozed.push(item);
    } else if (isMissed(item, today)) {
      sections.missed.push(item);
    } else if (item.dueOn < today) {
      sections.overdue.push(item);
    } else if (item.dueOn < nextMonday) {
      const last = sections.thisWeek.at(-1);
      if (last?.day === item.dueOn) {
        last.items.push(item);
      } else {
        sections.thisWeek.push({ day: item.dueOn, items: [item] });
      }
    } else if (item.dueOn < afterNext) {
      sections.nextWeek.push(item);
    } else {
      sections.later.push(item);
    }
  }
  sections.nearest = sections.nextWeek[0] ?? sections.later[0] ?? null;
  sections.snoozed.sort((a, b) => (a.snoozedUntil ?? "").localeCompare(b.snoozedUntil ?? ""));
  return sections;
}

/** Days until due: negative when overdue (*po termínu 2 dny*), 0 today, 1 tomorrow. */
export function daysUntil(dueOn: string, today: string): number {
  return daysBetween(today, dueOn);
}

/** Rows a deadlines section shows before *Zobrazit všech N* / *Načíst další* (03 §26, M9 review M5). */
export const SECTION_PAGE = 10;

/** The first `limit` items of day groups, keeping the grouping. */
export function takeFromGroups<T>(groups: readonly { day: string; items: T[] }[], limit: number): { day: string; items: T[] }[] {
  const out: { day: string; items: T[] }[] = [];
  let left = limit;
  for (const group of groups) {
    if (left <= 0) {
      break;
    }
    out.push({ day: group.day, items: group.items.slice(0, left) });
    left -= group.items.length;
  }
  return out;
}
