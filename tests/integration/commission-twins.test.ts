import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  commissionMinor,
  firstYearInstalments,
  instalmentMinor,
  linearClawbackMinor,
  monthIndex,
  type PaymentFrequency,
  startedMonths,
  toleranceMinor,
  zdpzClawbackMinor,
} from "@/shared/commission";

import { setupIsolationWorld } from "../support/isolation";

/**
 * The matching job computes in SQL, the UI and the demo generator in
 * TypeScript (src/shared/commission.ts): both must agree to the haléř on
 * any input, as the application role (the functions are granted to
 * kmen_user only).
 */
const h = setupIsolationWorld();

const FREQUENCIES: PaymentFrequency[] = ["monthly", "quarterly", "semiannual", "annual", "single"];
const day = fc.date({ min: new Date("2015-01-01T00:00:00Z"), max: new Date("2035-12-31T00:00:00Z"), noInvalidDate: true }).map((date) => date.toISOString().slice(0, 10));

describe("SQL and TypeScript commission twins", () => {
  it("agree on commission, tolerance and instalments", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.bigInt({ min: -(10n ** 11n), max: 10n ** 11n }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.constantFrom(...FREQUENCIES),
        fc.integer({ min: 1, max: 60 }),
        async (base, rate, frequency, vehicles) => {
          const premium = base < 0n ? -base : base;
          const [row] = await h.as(h.world().managerX, h.world().orgX, (tx) =>
            tx.$queryRaw<{ commission: bigint; tolerance: bigint; instalment: bigint }[]>`
              SELECT app.commission_minor(${base}::bigint, ${rate}::int) AS commission,
                     app.tolerance_minor(${base}::bigint) AS tolerance,
                     app.instalment_minor(${premium}::bigint, ${frequency}::public.payment_frequency, ${vehicles}::int) AS instalment`,
          );
          expect(row).toEqual({ commission: commissionMinor(base, rate), tolerance: toleranceMinor(base), instalment: instalmentMinor(premium, frequency, vehicles) });
        },
      ),
      { numRuns: 200 },
    );
    // 200 transactions, each on a fresh socket like the Worker: seconds, more under load.
  }, 60_000);

  it("agree on months in force, first-year instalments and clawbacks", async () => {
    await fc.assert(
      fc.asyncProperty(day, day, fc.constantFrom(...FREQUENCIES), fc.bigInt({ min: 0n, max: 10n ** 10n }), fc.integer({ min: 1, max: 72 }), async (a, b, frequency, paid, window) => {
        const [start, end] = a <= b ? [a, b] : [b, a];
        const months = startedMonths(start, end);
        const [row] = await h.as(h.world().managerX, h.world().orgX, (tx) =>
          tx.$queryRaw<{ month_diff: number; started: number; first_year: number; linear: bigint; zdpz: bigint }[]>`
            SELECT app.month_index(${end}::date) - app.month_index(${start}::date) AS month_diff,
                   app.started_months(${start}::date, ${end}::date) AS started,
                   app.first_year_instalments(${start}::date, ${end}::date, ${frequency}::public.payment_frequency) AS first_year,
                   app.linear_clawback_minor(${paid}::bigint, ${months}::int, ${window}::int) AS linear,
                   app.zdpz_clawback_minor(${paid}::bigint, ${months}::int, ${window}::int) AS zdpz`,
        );
        expect(row).toEqual({
          month_diff: monthIndex(end) - monthIndex(start),
          started: months,
          first_year: firstYearInstalments(start, end, frequency),
          linear: linearClawbackMinor(paid, months, window),
          zdpz: zdpzClawbackMinor(paid, months, window),
        });
      }),
      { numRuns: 200 },
    );
    // 200 transactions, each on a fresh socket like the Worker: seconds, more under load.
  }, 60_000);
});
