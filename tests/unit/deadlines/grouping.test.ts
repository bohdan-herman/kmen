import { describe, expect, it } from "vitest";

import { daysUntil, effectiveStatus, type Groupable, groupDeadlines, takeFromGroups } from "@/features/deadlines/grouping";
import { deadlineActionSchema, deadlineSearchParams, parseDeadlineSearchParams } from "@/features/deadlines/schemas";
import { nextPayout, statementDueDay } from "@/features/deadlines/server/deadlines";

/** Deadline grouping and snooze rules (04-screens §10), the payout and statement days. */

const TODAY = "2026-12-09"; // a Wednesday; this week is 7.–13. 12.

function item(key: string, dueOn: string, extra: Partial<Groupable> = {}): Groupable {
  return { key, dueOn, status: "open", snoozedUntil: null, ...extra };
}

describe("groupDeadlines", () => {
  it("sorts into overdue, this week by day, next week and later", () => {
    const sections = groupDeadlines(
      [item("a", "2026-12-08"), item("b", "2026-12-10"), item("c", "2026-12-10"), item("d", "2026-12-13"), item("e", "2026-12-14"), item("f", "2026-12-21"), item("g", "2026-12-01")],
      TODAY,
    );
    expect(sections.overdue.map((entry) => entry.key)).toEqual(["g", "a"]);
    expect(sections.thisWeek).toEqual([
      { day: "2026-12-10", items: [expect.objectContaining({ key: "b" }), expect.objectContaining({ key: "c" })] },
      { day: "2026-12-13", items: [expect.objectContaining({ key: "d" })] },
    ]);
    expect(sections.nextWeek.map((entry) => entry.key)).toEqual(["e"]);
    expect(sections.later.map((entry) => entry.key)).toEqual(["f"]);
  });

  it("moves a renewal whose notice can no longer arrive into missed, never overdue (R2)", () => {
    const sections = groupDeadlines(
      [
        item("late", "2026-12-01", { kind: "renewal_notice", noticeDeadline: "2026-12-09" }),
        item("missed", "2026-11-20", { kind: "renewal_notice", noticeDeadline: "2026-12-08" }),
        item("statement", "2026-11-20", { kind: "statement_overdue", noticeDeadline: null }),
        item("missed-done", "2026-11-20", { kind: "renewal_notice", noticeDeadline: "2026-12-01", status: "done" }),
      ],
      TODAY,
    );
    // The notice may still arrive today: overdue. A day later it cannot: missed.
    expect(sections.overdue.map((entry) => entry.key)).toEqual(["statement", "late"]);
    expect(sections.missed.map((entry) => entry.key)).toEqual(["missed"]);
    expect(sections.done.map((entry) => entry.key)).toEqual(["missed-done"]);
  });

  it("keeps done and snoozed apart; an expired snooze is open again; dismissed disappears", () => {
    const sections = groupDeadlines(
      [
        item("done", "2026-12-08", { status: "done" }),
        item("snoozed", "2026-12-08", { status: "snoozed", snoozedUntil: "2026-12-15" }),
        item("expired", "2026-12-08", { status: "snoozed", snoozedUntil: "2026-12-09" }),
        item("gone", "2026-12-10", { status: "dismissed" }),
      ],
      TODAY,
    );
    expect(sections.done.map((entry) => entry.key)).toEqual(["done"]);
    expect(sections.snoozed.map((entry) => entry.key)).toEqual(["snoozed"]);
    expect(sections.overdue.map((entry) => entry.key)).toEqual(["expired"]);
    expect(sections.thisWeek).toEqual([]);
    expect(effectiveStatus(item("x", TODAY, { status: "snoozed", snoozedUntil: "2026-12-10" }), TODAY)).toBe("snoozed");
  });

  it("names the nearest deadline when this week is empty", () => {
    const sections = groupDeadlines([item("later", "2027-01-04"), item("next", "2026-12-14")], TODAY);
    expect(sections.thisWeek).toEqual([]);
    expect(sections.nearest?.key).toBe("next");
  });

  it("counts days until due", () => {
    expect(daysUntil("2026-12-11", TODAY)).toBe(2);
    expect(daysUntil("2026-12-07", TODAY)).toBe(-2);
  });
});

describe("payout and statement days", () => {
  it("pays last month on the payout day, then this month next month", () => {
    expect(nextPayout("2026-12-09", 10)).toEqual({ month: "2026-11", dueOn: "2026-12-10" });
    expect(nextPayout("2026-12-10", 10)).toEqual({ month: "2026-11", dueOn: "2026-12-10" });
    expect(nextPayout("2026-12-11", 10)).toEqual({ month: "2026-12", dueOn: "2027-01-10" });
  });

  it("is overdue three days after the insurer's day in the next month, clamped to the month", () => {
    expect(statementDueDay("2026-11", 8)).toBe("2026-12-11");
    expect(statementDueDay("2027-01", 28)).toBe("2027-03-03");
  });
});

describe("deadline inputs", () => {
  it("round-trips the filter in the URL and ignores junk", () => {
    const filter = { mine: true, kind: "renewal_notice" as const, advisor: "00000000-0000-4000-8000-000000000001" };
    expect(parseDeadlineSearchParams(Object.fromEntries(deadlineSearchParams(filter)))).toEqual(filter);
    expect(parseDeadlineSearchParams({ mine: "yes", kind: "drop", advisor: "x" })).toEqual({ mine: false, kind: null, advisor: null });
  });

  it("accepts only subject keys of the action's kind", () => {
    const base = { version: null, action: { op: "done" } };
    expect(deadlineActionSchema.safeParse({ ...base, kind: "renewal_notice", subjectKey: "policy:00000000-0000-4000-8000-000000000001:2027-02-25" }).success).toBe(true);
    expect(deadlineActionSchema.safeParse({ ...base, kind: "renewal_notice", subjectKey: "payout:2026-11" }).success).toBe(false);
    expect(deadlineActionSchema.safeParse({ ...base, kind: "payout_due", subjectKey: "payout:2026-11" }).success).toBe(true);
    expect(deadlineActionSchema.safeParse({ ...base, kind: "statement_overdue", subjectKey: "insurer:not-a-uuid:2026-11" }).success).toBe(false);
  });
});

describe("takeFromGroups", () => {
  const groups = [
    { day: "2026-12-07", items: ["a", "b", "c"] },
    { day: "2026-12-08", items: ["d", "e"] },
    { day: "2026-12-09", items: ["f"] },
  ];

  it("keeps the day grouping while taking the first items", () => {
    expect(takeFromGroups(groups, 4)).toEqual([
      { day: "2026-12-07", items: ["a", "b", "c"] },
      { day: "2026-12-08", items: ["d"] },
    ]);
  });

  it("returns every group when the limit is not reached", () => {
    expect(takeFromGroups(groups, 10)).toEqual(groups);
    expect(takeFromGroups(groups, 0)).toEqual([]);
  });
});
