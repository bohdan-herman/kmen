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
    month: null,
    citation: null,
    missingRule: false,
    canAct: true,
  };
}

describe("summariseDeadlines", () => {
  it("lists overdue items first, then this week's, five at most, and counts all of them by kind", () => {
    const items = [
      item("a", "renewal_notice", "2026-12-12"),
      item("b", "renewal_notice", "2026-12-08"),
      item("c", "payout_due", "2026-12-11"),
      item("d", "statement_overdue", "2026-12-01"),
      item("e", "renewal_notice", "2026-12-13"),
      item("f", "clawback_expected", "2026-12-13"),
      item("g", "renewal_notice", "2026-12-14"),
      item("h", "renewal_notice", "2026-12-09", "done"),
    ];
    const summary = summariseDeadlines(items, TODAY);
    expect(summary.rows.map((row) => row.key)).toEqual(["d", "b", "c", "a", "e"]);
    expect(summary.count).toBe(6);
    expect(summary.byKind).toEqual({ renewal_notice: 3, payout_due: 1, statement_overdue: 1, clawback_expected: 1 });
    expect(summary.nearest).toBeNull();
  });

  it("names the nearest later deadline when nothing is due this week", () => {
    const summary = summariseDeadlines([item("later", "renewal_notice", "2027-01-14"), item("next", "payout_due", "2026-12-15")], TODAY);
    expect(summary).toMatchObject({ rows: [], count: 0, byKind: {} });
    expect(summary.nearest?.key).toBe("next");
  });
});
