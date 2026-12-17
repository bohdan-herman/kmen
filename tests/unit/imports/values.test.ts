import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { decimalToMinor, excelSerialToIso, parseAmount, parseDate, parseMonths, parsePeriod } from "@/features/imports/parser/values";

import { DATES, formatAmount } from "../../../src/features/demo/seed/statements.ts";

const minor = fc.integer({ min: -9_999_999_999, max: 9_999_999_999 });

describe("amounts (ADR 0008)", () => {
  it.each([
    ["1 234,50", ",", 123_450],
    ["1 234,50", ",", 123_450],
    ["1.234,50", ",", 123_450],
    ["1234,5", ",", 123_450],
    ["1234.50", ".", 123_450],
    ["1,234.50", ".", 123_450],
    ["(1234.50)", ".", -123_450],
    ["1 234,50-", ",", -123_450],
    ["-1 234,50", ",", -123_450],
    ["−1 234,50", ",", -123_450],
    ["1 234,50 Kč", ",", 123_450],
    ["1 234,50- Kč", ",", -123_450],
    ["412", ",", 41_200],
    ["0,005", ",", 1],
    ["-0,005", ",", -1],
    ["1,004", ",", 100],
  ] as const)("%s (decimal %s) → %i haléřů", (text, decimal, expected) => {
    expect(decimalToMinor(text, decimal)).toBe(expected);
  });

  it.each(["123,4O", "1,2,3", "abc", "--5", "1 234;50", ""])("refuses %j", (text) => {
    expect(decimalToMinor(text, ",")).toBeUndefined();
  });

  it("reads back every amount the seed writes, in every insurer's style", () => {
    const styles = [
      { thousands: " ", decimal: ",", negative: "leading" },
      { thousands: "", decimal: ",", negative: "leading" },
      { thousands: "", decimal: ".", negative: "parens" },
      { thousands: " ", decimal: ",", negative: "trailing", suffix: "Kč" },
      { thousands: ".", decimal: ",", negative: "leading" },
      { thousands: "", decimal: ",", negative: "leading", trimZero: true },
    ] as const;
    fc.assert(
      fc.property(minor, fc.constantFrom(...styles), (value, style) => {
        expect(decimalToMinor(formatAmount(value, style), style.decimal)).toBe(value);
      }),
    );
  });

  it("turns Excel doubles into exact haléře, rounding half away from zero", () => {
    expect(parseAmount(1.005, ",")).toEqual({ ok: true, value: 101 });
    expect(parseAmount(-1.005, ",")).toEqual({ ok: true, value: -101 });
    expect(parseAmount(337.8, ",")).toEqual({ ok: true, value: 33_780 });
    fc.assert(
      fc.property(minor, (value) => {
        expect(parseAmount(value / 100, ",")).toEqual({ ok: true, value });
      }),
    );
  });

  it("separates empty, invalid and out-of-range cells", () => {
    expect(parseAmount(null, ",")).toBeNull();
    expect(parseAmount("  ", ",")).toBeNull();
    expect(parseAmount("12,x", ",")).toEqual({ ok: false, code: "invalid" });
    expect(parseAmount("100 000 000,00", ",")).toEqual({ ok: false, code: "out_of_range" });
    expect(parseAmount(1e300, ",")).toEqual({ ok: false, code: "invalid" });
    expect(parseAmount(Number.NaN, ",")).toEqual({ ok: false, code: "invalid" });
  });
});

const isoDate = fc.date({ min: new Date("1990-01-01T00:00:00Z"), max: new Date("2099-12-31T00:00:00Z"), noInvalidDate: true }).map((date) => date.toISOString().slice(0, 10));

describe("dates", () => {
  it("reads back every date in every written format", () => {
    fc.assert(
      fc.property(isoDate, (iso) => {
        expect(parseDate(DATES.dmyLoose(iso), "d.m.yyyy")).toEqual({ ok: true, value: iso });
        expect(parseDate(DATES.dmyPadded(iso), "d.m.yyyy")).toEqual({ ok: true, value: iso });
        expect(parseDate(DATES.iso(iso), "yyyy-mm-dd")).toEqual({ ok: true, value: iso });
        expect(parseDate(DATES.excel(iso), "d.m.yyyy")).toEqual({ ok: true, value: iso });
        expect(excelSerialToIso(DATES.excel(iso))).toBe(iso);
      }),
    );
  });

  it("reads two-digit years as 20yy", () => {
    expect(parseDate("01.02.26", "d.m.yy")).toEqual({ ok: true, value: "2026-02-01" });
    expect(parseDate("01.02.2026", "d.m.yy")).toEqual({ ok: false, code: "invalid" });
    fc.assert(
      fc.property(isoDate.filter((iso) => iso >= "2000-01-01"), (iso) => {
        expect(parseDate(DATES.dmyShort(iso), "d.m.yy")).toEqual({ ok: true, value: iso });
      }),
    );
  });

  it.each([
    ["31.2.2026", "d.m.yyyy"],
    ["29.2.2025", "d.m.yyyy"],
    ["1.13.2026", "d.m.yyyy"],
    ["2026-02-30", "yyyy-mm-dd"],
    ["1.2.1850", "d.m.yyyy"],
    ["zítra", "d.m.yyyy"],
  ] as const)("refuses %s", (text, format) => {
    expect(parseDate(text, format)).toEqual({ ok: false, code: "invalid" });
  });

  it("accepts spaces after the dots and leap days", () => {
    expect(parseDate("1. 2. 2026", "d.m.yyyy")).toEqual({ ok: true, value: "2026-02-01" });
    expect(parseDate("29.2.2028", "d.m.yyyy")).toEqual({ ok: true, value: "2028-02-29" });
  });

  it("reads statement periods as the first day of the month", () => {
    expect(parsePeriod("11/2026")).toEqual({ ok: true, value: "2026-11-01" });
    expect(parsePeriod("2/2026")).toEqual({ ok: true, value: "2026-02-01" });
    expect(parsePeriod("2026-02")).toEqual({ ok: true, value: "2026-02-01" });
    expect(parsePeriod(DATES.excel("2026-02-17"))).toEqual({ ok: true, value: "2026-02-01" });
    expect(parsePeriod("13/2026")).toEqual({ ok: false, code: "invalid" });
    expect(parsePeriod(null)).toBeNull();
  });
});

describe("months in force", () => {
  it("accepts whole numbers 0–600", () => {
    expect(parseMonths(0)).toEqual({ ok: true, value: 0 });
    expect(parseMonths("60")).toEqual({ ok: true, value: 60 });
    expect(parseMonths(601)).toEqual({ ok: false, code: "out_of_range" });
    expect(parseMonths("12,5")).toEqual({ ok: false, code: "invalid" });
    expect(parseMonths(2.5)).toEqual({ ok: false, code: "invalid" });
  });
});
