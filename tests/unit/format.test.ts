import { describe, expect, it } from "vitest";

import { formatCount, formatDate, formatFileSize, formatMoneyMinor, formatMonth, formatMonthShort } from "@/shared/format";

const NBSP = " ";

describe("formatDate", () => {
  it("writes Czech dates numerically with non-breaking spaces", () => {
    expect(formatDate(new Date("2026-12-15T10:00:00Z"), "cs")).toBe(`15.${NBSP}12.${NBSP}2026`);
  });

  it("writes English dates day before month (en-GB), never US order", () => {
    expect(formatDate(new Date("2026-12-15T10:00:00Z"), "en")).toBe(`15${NBSP}Dec${NBSP}2026`);
    expect(formatDate(new Date("2026-12-08T10:00:00Z"), "en")).not.toContain("/");
  });

  it("uses Prague time, so a late-evening UTC instant is already the next Czech day", () => {
    expect(formatDate(new Date("2026-12-14T23:30:00Z"), "cs")).toBe(`15.${NBSP}12.${NBSP}2026`);
  });
});

/** Intl separates groups with (narrow) no-break spaces; compare on plain spaces. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

describe("statement formatters", () => {
  it("formats haléře as crowns with two decimals, negative amounts included", () => {
    expect(plain(formatMoneyMinor(123_456, "cs"))).toBe("1 234,56 Kč");
    expect(plain(formatMoneyMinor(-50, "cs"))).toBe("-0,50 Kč");
    expect(plain(formatMoneyMinor(123_456, "en"))).toBe("CZK 1,234.56");
  });

  it("groups counts per locale", () => {
    expect(plain(formatCount(50_036, "cs"))).toBe("50 036");
    expect(formatCount(50_036, "en")).toBe("50,036");
  });

  it("writes file sizes in decimal kB and MB, never 0 kB", () => {
    expect(plain(formatFileSize(1, "cs"))).toBe("1 kB");
    expect(plain(formatFileSize(412_000, "cs"))).toBe("412 kB");
    expect(plain(formatFileSize(15 * 1024 * 1024, "cs"))).toBe("15,7 MB");
    expect(plain(formatFileSize(15 * 1024 * 1024, "en"))).toBe("15.7 MB");
  });

  it("names months in the nominative in Czech and in full in English", () => {
    expect(plain(formatMonth("2026-11", "cs"))).toBe("listopad 2026");
    expect(formatMonth("2026-11", "en")).toBe("November 2026");
    expect(plain(formatMonthShort("2026-01", "en"))).toBe("Jan 26");
    expect(formatMonthShort("2026-12", "cs")).toMatch(/^\S+\s26$/);
  });
});
