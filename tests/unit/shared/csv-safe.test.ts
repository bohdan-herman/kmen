import { describe, expect, it } from "vitest";

import { csvAmount, minorToCsv, toCsv } from "@/shared/csv-safe";

describe("csv-safe (T-OUT-02)", () => {
  it("quotes every field, doubles quotes and starts with a BOM and CRLF lines", () => {
    expect(toCsv(["A", "B"], [["x", 'say "hi"']])).toBe('﻿"A";"B"\r\n"x";"say ""hi"""\r\n');
  });

  it("prefixes text a spreadsheet would run as a formula", () => {
    for (const dangerous of ["=1+1", "+420", "-2", "@SUM(A1)", "\tx", "\rx"]) {
      expect(toCsv(["h"], [[dangerous]])).toContain(`"'${dangerous}"`);
    }
    expect(toCsv(["h"], [["Novák = OK"]])).toContain('"Novák = OK"');
  });

  it("prefixes formulas behind leading whitespace and in full-width forms (SEC-21)", () => {
    for (const dangerous of [" =1+1", "\n=HYPERLINK(1)", "  @SUM(A1)", "＝1+1", "＋420", "－2", "＠SUM(A1)"]) {
      expect(toCsv(["h"], [[dangerous]])).toContain(`"'${dangerous}"`);
    }
    expect(toCsv(["h"], [[" Novák"]])).toContain('" Novák"');
  });

  it("leaves amounts as numbers and refuses anything that is not a plain decimal", () => {
    expect(minorToCsv(-31_840)).toEqual({ amount: "-318,40" });
    expect(minorToCsv(5)).toEqual({ amount: "0,05" });
    expect(toCsv(["h"], [[minorToCsv(-31_840)]])).toContain('"-318,40"');
    expect(() => csvAmount("=1")).toThrow();
    expect(toCsv(["h"], [[null]])).toContain('""');
  });
});
