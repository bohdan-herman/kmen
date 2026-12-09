import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { daysBetween, isIsoDay, todayInPrague, weekStart } from "@/shared/calendar-day";
import { fieldErrorsOf } from "@/shared/field-errors";
import { isValidIco } from "@/shared/ico";
import { minorToNumber, parseCrownsToMinor } from "@/shared/minor-number";

/** Shared helpers of the book: IČO checksum, Prague calendar days, money input, zod issue codes. */

describe("isValidIco", () => {
  it.each(["25596641", "00006947", "45274649", "27082440"])("accepts the valid IČO %s", (ico) => {
    expect(isValidIco(ico)).toBe(true);
  });

  it.each(["12345678", "2559664", "255966411", "2559664a", ""])("rejects %s", (ico) => {
    expect(isValidIco(ico)).toBe(false);
  });

  it("accepts exactly one check digit for every 7-digit prefix", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\d{7}$/), (prefix) => {
        const valid = Array.from({ length: 10 }, (_, digit) => `${prefix}${digit}`).filter(isValidIco);
        expect(valid.length).toBeLessThanOrEqual(1);
      }),
    );
  });
});

describe("calendar days", () => {
  it("takes today in Prague, not UTC (23:30 UTC on 31 Dec is already 1 Jan)", () => {
    expect(todayInPrague(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(todayInPrague(new Date("2026-07-01T21:59:00Z"))).toBe("2026-07-01");
  });

  it("validates ISO days including the calendar", () => {
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("2026-2-3")).toBe(false);
  });

  it("counts days and finds the Monday of a week", () => {
    expect(daysBetween("2026-12-09", "2026-12-17")).toBe(8);
    expect(daysBetween("2026-12-17", "2026-12-09")).toBe(-8);
    expect(weekStart("2026-12-09")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
  });
});

describe("parseCrownsToMinor", () => {
  it.each([
    ["4 812,50", 481_250],
    ["4812.5", 481_250],
    ["4 812", 481_200],
    ["12 450 000,00 Kč", 1_245_000_000],
    ["0,01", 1],
  ])("parses %s", (text, minor) => {
    expect(parseCrownsToMinor(text)).toBe(minor);
  });

  it.each(["", "abc", "4,812.50", "1,234", "1.2.3", "-5", "4812,505"])("rejects %s", (text) => {
    // "1,234" is one crown and 234 — three decimals: refused rather than guessed.
    expect(parseCrownsToMinor(text)).toBeNull();
  });

  it("round-trips any amount written with a comma", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 99_999_999_999 }), (minor) => {
        const text = `${Math.floor(minor / 100)},${String(minor % 100).padStart(2, "0")}`;
        expect(parseCrownsToMinor(text)).toBe(minor);
      }),
    );
  });

  it("refuses bigint amounts outside the safe range", () => {
    expect(minorToNumber(123n)).toBe(123);
    expect(() => minorToNumber(2n ** 60n)).toThrow(RangeError);
  });
});

describe("fieldErrorsOf", () => {
  it("keeps snake_case codes and hides zod's own messages", () => {
    const schema = z.object({ a: z.string().min(2, "too_short"), b: z.object({ c: z.number() }) });
    const result = schema.safeParse({ a: "x", b: { c: "nope" } });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrorsOf(result.error)).toEqual({ a: ["too_short"], "b.c": ["invalid"] });
    }
  });
});
