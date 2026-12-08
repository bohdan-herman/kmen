import { describe, expect, it } from "vitest";

import { formatDate } from "@/shared/format";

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
