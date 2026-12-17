import { describe, expect, it } from "vitest";

import type { DeadlineItemDto } from "@/features/deadlines/server/deadlines";
import { summariseDeadlines } from "@/features/overview/server/overview";

const TODAY = "2026-12-10"; // a Thursday; the week runs 7–13 December

function item(key: string, kind: DeadlineItemDto["kind"], dueOn: string, status: DeadlineItemDto["status"] = "open"): DeadlineItemDto {
  return {
    key,
    kind,
    subjectKey: key,
    dueOn,
    status,
    snoozedUntil: null,
    note: null,
    assigneeId: null,
    assigneeName: null,
    version: null,
    advisorId: null,
    advisorName: null,
    policyId: null,
    policyNumber: null,
    clientName: null,
    insurerCode: null,
    insurerName: null,
    productLine: null,
    noticeDeadline: null,
    renewsOn: null,
    month: null,
    citation: null,
    missingRule: false,
    canAct: true,
  };
}

describe("summariseDeadlines", () => {
  it("counts and lists only what is due from today to Sunday; overdue items are a separate count (M9 review M4)", () => {
    const items = [
      item("a", "renewal_notice", "2026-12-12"),
      item("b", "renewal_notice", "2026-12-08"),
      item("c", "payout_due", "2026-12-11"),
      item("d", "statement_overdue", "2026-12-01"),
      item("e", "renewal_notice", "2026-12-13"),
      item("f", "clawback_expected", "2026-12-13"),
      item("g", "renewal_notice", "2026-12-14"),
      item("h", "renewal_notice", "2026-12-09", "done"),
      item("i", "renewal_notice", "2026-12-10"),
      item("j", "payout_due", "2026-12-13"),
    ];
    const summary = summariseDeadlines(items, TODAY);
    expect(summary.rows.map((row) => row.key)).toEqual(["i", "c", "a", "e", "f"]);
    expect(summary.count).toBe(6);
    expect(summary.byKind).toEqual({ renewal_notice: 3, payout_due: 2, clawback_expected: 1 });
    expect(summary.overdue).toBe(2);
    expect(summary.nearest).toBeNull();
  });

  it("names the nearest later deadline when nothing is due this week", () => {
    const summary = summariseDeadlines([item("later", "renewal_notice", "2027-01-14"), item("next", "payout_due", "2026-12-15")], TODAY);
    expect(summary).toMatchObject({ rows: [], count: 0, byKind: {}, overdue: 0 });
    expect(summary.nearest?.key).toBe("next");
  });

  it("gives the advisor's next deadline as the earliest upcoming renewal they can act on, never an overdue item", () => {
    const items = [
      item("late-clawback", "clawback_expected", "2026-10-13"),
      item("payout", "payout_due", "2026-12-11"),
      { ...item("colleague", "renewal_notice", "2026-12-12"), canAct: false },
      item("renewal", "renewal_notice", "2027-01-07"),
    ];
    expect(summariseDeadlines(items, TODAY).next?.key).toBe("renewal");
    expect(summariseDeadlines(items.slice(0, 3), TODAY).next?.key).toBe("payout");
    expect(summariseDeadlines(items.slice(0, 1), TODAY).next).toBeNull();
  });
});
