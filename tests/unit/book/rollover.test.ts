import { describe, expect, it } from "vitest";

import { nextInsurancePeriod, rolledPeriod } from "@/features/book/server/rollover";

describe("nextInsurancePeriod", () => {
  it("starts the day after the old end and lasts a year", () => {
    expect(nextInsurancePeriod("2026-12-09")).toEqual({ start: "2026-12-10", end: "2027-12-09" });
  });

  it("crosses the year end", () => {
    expect(nextInsurancePeriod("2026-12-31")).toEqual({ start: "2027-01-01", end: "2027-12-31" });
  });

  it("ends a period that starts on 29 February on 28 February", () => {
    expect(nextInsurancePeriod("2028-02-28")).toEqual({ start: "2028-02-29", end: "2029-02-28" });
  });

  it("ends a period starting on 1 March in a leap year on the last day of February", () => {
    expect(nextInsurancePeriod("2027-02-28")).toEqual({ start: "2027-03-01", end: "2028-02-29" });
  });
});

describe("rolledPeriod", () => {
  it("rolls once when the period ended yesterday", () => {
    expect(rolledPeriod("2026-12-09", "2026-12-10")).toEqual({ start: "2026-12-10", end: "2027-12-09" });
  });

  it("catches up when the job missed whole years", () => {
    expect(rolledPeriod("2024-03-14", "2026-12-10")).toEqual({ start: "2026-03-15", end: "2027-03-14" });
  });

  it("keeps a period that ends today as the current one", () => {
    expect(rolledPeriod("2025-12-10", "2026-12-10")).toEqual({ start: "2025-12-11", end: "2026-12-10" });
  });
});
