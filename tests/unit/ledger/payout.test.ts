import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { advisorShareMinor, parseAmountInput, parseSplitPercent } from "@/features/ledger/payout";

/**
 * Payout arithmetic (ADR 0010, 04-screens §9.2): the advisor's split of the
 * net commission, rounded once half away from zero, plus adjustments that
 * are not split again. Exact for any integer haléře.
 */
describe("advisorShareMinor", () => {
  it("matches the design's example row: (612 400 − 14 100) × 60 % = 358 980 Kč", () => {
    expect(advisorShareMinor({ grossCommissionMinor: 61_240_000n, clawbacksMinor: -1_410_000n, adjustmentsMinor: 0n, splitBp: 6_000 })).toBe(35_898_000n);
  });

  it("adds adjustments after the split and gives the house book nothing at a 0 split", () => {
    expect(advisorShareMinor({ grossCommissionMinor: 10_000n, clawbacksMinor: 0n, adjustmentsMinor: 150_000n, splitBp: 5_000 })).toBe(155_000n);
    expect(advisorShareMinor({ grossCommissionMinor: 10_000n, clawbacksMinor: -500n, adjustmentsMinor: 0n, splitBp: 0 })).toBe(0n);
  });

  it("rounds half away from zero, also when clawbacks outweigh commission", () => {
    expect(advisorShareMinor({ grossCommissionMinor: 1n, clawbacksMinor: 0n, adjustmentsMinor: 0n, splitBp: 5_000 })).toBe(1n);
    expect(advisorShareMinor({ grossCommissionMinor: 0n, clawbacksMinor: -1n, adjustmentsMinor: 0n, splitBp: 5_000 })).toBe(-1n);
  });

  it("equals the exact rational share rounded half away from zero, for any inputs", () => {
    const money = fc.bigInt({ min: -10_000_000_000n, max: 10_000_000_000n });
    fc.assert(
      fc.property(money, fc.bigInt({ min: -10_000_000_000n, max: 0n }), money, fc.integer({ min: 0, max: 10_000 }), (gross, clawbacks, adjustments, splitBp) => {
        const net = (gross + clawbacks) * BigInt(splitBp);
        const magnitude = net < 0n ? -net : net;
        const rounded = (magnitude + 5_000n) / 10_000n;
        const expected = (net < 0n ? -rounded : rounded) + adjustments;
        expect(advisorShareMinor({ grossCommissionMinor: gross, clawbacksMinor: clawbacks, adjustmentsMinor: adjustments, splitBp })).toBe(expected);
      }),
    );
  });
});

describe("parseAmountInput", () => {
  it.each([
    ["1 500,00", 150_000],
    ["1 500,5", 150_050],
    ["−250", -25_000],
    ["-42,50 Kč", -4_250],
    ["1500.00", 150_000],
    ["0", 0],
  ])("reads %s as %i haléřů", (text, minor) => {
    expect(parseAmountInput(text)).toBe(minor);
  });

  it.each(["", "abc", "1,234", "1.5.0", "=1+1", "12345678901"])("refuses %s", (text) => {
    expect(parseAmountInput(text)).toBeNull();
  });
});

describe("parseSplitPercent", () => {
  it.each([
    ["60", 6_000],
    ["55,5", 5_550],
    ["55.25 %", 5_525],
    ["0", 0],
    ["100", 10_000],
  ])("reads %s as %i bp", (text, bp) => {
    expect(parseSplitPercent(text)).toBe(bp);
  });

  it.each(["100,01", "101", "-5", "6,125", "šedesát"])("refuses %s", (text) => {
    expect(parseSplitPercent(text)).toBeNull();
  });
});
