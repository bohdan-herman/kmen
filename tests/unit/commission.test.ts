import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  commissionMinor,
  divRoundHalfAway,
  firstYearInstalments,
  inForce,
  instalmentDue,
  instalmentMinor,
  linearClawbackMinor,
  monthIndex,
  nextMonthStart,
  policyYear,
  startedMonths,
  toleranceMinor,
  withinTolerance,
  zdpzClawbackMinor,
} from "@/shared/commission";

describe("rounding", () => {
  it("rounds half away from zero", () => {
    expect([divRoundHalfAway(5n, 2n), divRoundHalfAway(-5n, 2n), divRoundHalfAway(4n, 3n), divRoundHalfAway(-5n, 3n)]).toEqual([3n, -3n, 1n, -2n]);
  });

  it("never lands more than half a unit from the exact quotient", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), fc.bigInt({ min: 1n, max: 10n ** 6n }), (n, d) => {
        const q = divRoundHalfAway(n, d);
        const twice = 2n * (q * d - n);
        return (twice < 0n ? -twice : twice) <= d;
      }),
    );
  });
});

describe("commission arithmetic (docs/04 §2)", () => {
  it("computes commission in haléře from basis points", () => {
    expect(commissionMinor(41_200n, 1_000)).toBe(4_120n);
    expect(commissionMinor(12_345n, 1_250)).toBe(1_543n);
    expect(commissionMinor(5n, 1_000)).toBe(1n);
  });

  it("tolerates one koruna or one percent, whichever is larger", () => {
    expect(toleranceMinor(5_000n)).toBe(100n);
    expect(toleranceMinor(-50_000n)).toBe(500n);
    expect(withinTolerance(4_100n, 4_000n)).toBe(true);
    expect(withinTolerance(4_101n, 4_000n)).toBe(false);
  });

  it("splits a premium into instalments per vehicle", () => {
    expect(instalmentMinor(120_000n, "monthly")).toBe(10_000n);
    expect(instalmentMinor(100_001n, "quarterly", 3)).toBe(8_333n);
    expect(instalmentMinor(50_000n, "single")).toBe(50_000n);
  });

  it("counts started months and first-year instalments", () => {
    expect(startedMonths("2026-01-15", "2026-03-14")).toBe(2);
    expect(startedMonths("2026-01-15", "2026-03-15")).toBe(3);
    expect(firstYearInstalments("2026-01-01", "2026-03-31", "monthly")).toBe(3);
    expect(firstYearInstalments("2026-01-01", "2027-06-30", "quarterly")).toBe(4);
    expect(firstYearInstalments("2026-01-01", "2026-05-31", "annual")).toBe(1);
  });

  it("claws back linearly within the window and nothing after it", () => {
    expect(linearClawbackMinor(12_000n, 3, 12)).toBe(9_000n);
    expect(linearClawbackMinor(12_000n, 12, 12)).toBe(0n);
  });

  it("returns the unearned part of an acquisition commission pro rata to the legal cap (CZ-ZDPZ-50)", () => {
    expect(zdpzClawbackMinor(600_000n, 12, 60)).toBe(480_000n);
    expect(zdpzClawbackMinor(600_000n, 60, 60)).toBe(0n);
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 9n }), fc.integer({ min: 0, max: 80 }), (acquisition, months) => {
        const returned = zdpzClawbackMinor(acquisition, months, 60);
        return returned >= 0n && returned <= acquisition;
      }),
    );
  });
});

describe("calendar helpers", () => {
  it("indexes months and steps to the next one", () => {
    expect(monthIndex("2026-11-30") - monthIndex("2025-11-01")).toBe(12);
    expect(nextMonthStart("2026-12-01")).toBe("2027-01-01");
    expect(policyYear("2025-11-01", "2026-10-01")).toBe(1);
    expect(policyYear("2025-11-01", "2026-11-01")).toBe(2);
  });

  it("knows which months an instalment falls due in", () => {
    expect(inForce("2026-03-01", "2026-05-31", "2026-05-01")).toBe(true);
    expect(inForce("2026-03-01", "2026-05-31", "2026-06-01")).toBe(false);
    expect(instalmentDue("2026-02-01", null, "quarterly", "2026-11-01")).toBe(true);
    expect(instalmentDue("2026-02-01", null, "quarterly", "2026-10-01")).toBe(false);
    expect(instalmentDue("2026-02-01", null, "single", "2026-02-01")).toBe(false);
    expect(instalmentDue("2026-12-01", null, "monthly", "2026-11-01")).toBe(false);
  });
});
