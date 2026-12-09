import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { addDays, czechHolidays, easterSunday, isWorkingDay, noticeDeadline, sendByDate, workingDaysBefore } from "@/features/legal/dates";

const day = fc.date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2099-12-31T00:00:00Z"), noInvalidDate: true }).map((date) => date.toISOString().slice(0, 10));

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

describe("Easter and Czech holidays", () => {
  it("knows Easter Sunday", () => {
    expect([2016, 2024, 2025, 2026, 2027, 2038].map(easterSunday)).toEqual(["2016-03-27", "2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2038-04-25"]);
  });

  it("includes Good Friday from 2016 and Easter Monday", () => {
    expect(czechHolidays(2026).has("2026-04-03")).toBe(true);
    expect(czechHolidays(2026).has("2026-04-06")).toBe(true);
    expect(czechHolidays(2015).has("2015-04-03")).toBe(false);
    expect(czechHolidays(2026).size).toBe(13);
  });

  it("treats weekends and holidays as non-working days", () => {
    expect(isWorkingDay("2026-12-23")).toBe(true);
    expect(isWorkingDay("2026-12-24")).toBe(false);
    expect(isWorkingDay("2026-11-14")).toBe(false);
    expect(isWorkingDay("2026-10-28")).toBe(false);
  });
});

describe("notice deadline and send-by (CZ-OZ-2807)", () => {
  it("works through month ends, leap years and holidays", () => {
    expect(noticeDeadline("2026-12-31", 6)).toBe("2026-11-19");
    expect(noticeDeadline("2028-04-10", 6)).toBe("2028-02-28");
    expect(noticeDeadline("2024-04-11", 6)).toBe("2024-02-29");
    expect(noticeDeadline("2027-03-31", 6)).toBe("2027-02-17");
    // Deadline Thursday 19 Nov 2026: five working days back skips 17 Nov (holiday) and the weekend.
    expect(sendByDate("2026-11-19", 5)).toBe("2026-11-11");
    // Around Easter 2026 (3 and 6 April are holidays).
    expect(sendByDate("2026-04-09", 5)).toBe("2026-03-31");
    expect(workingDaysBefore("2027-01-04", 1)).toBe("2026-12-31");
  });

  it("puts the deadline exactly 42 days before the period end", () => {
    fc.assert(fc.property(day, (end) => daysBetween(noticeDeadline(end, 6), end) === 42));
  });

  it("makes send-by a working day before the deadline, with exactly five working days from it up to the deadline", () => {
    fc.assert(
      fc.property(day, (deadline) => {
        const sendBy = sendByDate(deadline, 5);
        let working = 0;
        for (let current = sendBy; current < deadline; current = addDays(current, 1)) {
          working += isWorkingDay(current) ? 1 : 0;
        }
        return isWorkingDay(sendBy) && sendBy < deadline && working === 5;
      }),
    );
  });
});
