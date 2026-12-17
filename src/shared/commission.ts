/**
 * Commission arithmetic (docs/04 §2, ADR 0010) — the TypeScript twins of the
 * SQL functions in migration `matching_engine` (`app.commission_minor`, …).
 * The matching job computes in SQL; the demo generator and the UI compute
 * here; tests/integration/commission-twins.test.ts proves both agree on
 * random inputs. Money is bigint haléře, rates are basis points, rounding is
 * half away from zero. Dates are ISO `YYYY-MM-DD` strings (calendar days, no
 * time zone).
 */

export type PaymentFrequency = "monthly" | "quarterly" | "semiannual" | "annual" | "single";

const BP = 10_000n;

/** n / d rounded half away from zero (d > 0). */
export function divRoundHalfAway(n: bigint, d: bigint): bigint {
  const quotient = n / d;
  const remainder = n % d;
  const twice = 2n * (remainder < 0n ? -remainder : remainder);
  if (twice < d) {
    return quotient;
  }
  return n < 0n ? quotient - 1n : quotient + 1n;
}

/** round(base × rate / 10 000) — `app.commission_minor`. */
export function commissionMinor(baseMinor: bigint, rateBp: number): bigint {
  return divRoundHalfAway(baseMinor * BigInt(rateBp), BP);
}

/** max(1.00 CZK, 1 % of |expected|) — `app.tolerance_minor`. */
export function toleranceMinor(expectedMinor: bigint): bigint {
  const absolute = expectedMinor < 0n ? -expectedMinor : expectedMinor;
  const onePercent = divRoundHalfAway(absolute, 100n);
  return onePercent > 100n ? onePercent : 100n;
}

/** Whether `actual` is within tolerance of `expected`. */
export function withinTolerance(actualMinor: bigint, expectedMinor: bigint): boolean {
  const delta = actualMinor - expectedMinor;
  return (delta < 0n ? -delta : delta) <= toleranceMinor(expectedMinor);
}

function parts(day: string): [number, number, number] {
  const [year = Number.NaN, month = Number.NaN, date = Number.NaN] = day.split("-").map(Number);
  return [year, month, date];
}

/** Months since year 0 — `app.month_index`. Works on `YYYY-MM` and `YYYY-MM-DD`. */
export function monthIndex(day: string): number {
  const [year, month] = parts(day);
  return year * 12 + month - 1;
}

/** Calendar months from `from` to `to` (negative when `to` is earlier). */
export function monthsBetween(from: string, to: string): number {
  return monthIndex(to) - monthIndex(from);
}

/** `app.instalments_per_year`. */
export function instalmentsPerYear(frequency: PaymentFrequency): number {
  switch (frequency) {
    case "monthly":
      return 12;
    case "quarterly":
      return 4;
    case "semiannual":
      return 2;
    case "annual":
      return 1;
    case "single":
      return 0;
  }
}

/** One instalment of one vehicle — `app.instalment_minor`. */
export function instalmentMinor(premiumAnnualMinor: bigint, frequency: PaymentFrequency, vehicles = 1): bigint {
  const n = instalmentsPerYear(frequency);
  if (n === 0) {
    return premiumAnnualMinor;
  }
  return divRoundHalfAway(premiumAnnualMinor, BigInt(n * Math.max(vehicles, 1)));
}

/** Started months in force, both ends inclusive — `app.started_months`. */
export function startedMonths(start: string, end: string): number {
  return monthsBetween(start, end) + (parts(end)[2] >= parts(start)[2] ? 1 : 0);
}

/** First-year instalments due while in force — `app.first_year_instalments`. */
export function firstYearInstalments(start: string, end: string, frequency: PaymentFrequency): number {
  const n = instalmentsPerYear(frequency);
  if (n === 0 || end < start) {
    return 0;
  }
  return Math.floor(Math.min(11, monthsBetween(start, end)) / (12 / n)) + 1;
}

/** linear(W) — `app.linear_clawback_minor`. */
export function linearClawbackMinor(paidMinor: bigint, months: number, windowMonths: number): bigint {
  if (windowMonths <= 0 || months >= windowMonths) {
    return 0n;
  }
  return divRoundHalfAway(paidMinor * BigInt(windowMonths - months), BigInt(windowMonths));
}

/** CZ-ZDPZ-50 pro rata — `app.zdpz_clawback_minor`. */
export function zdpzClawbackMinor(acquisitionMinor: bigint, months: number, capMonths: number): bigint {
  if (capMonths <= 0 || months >= capMonths) {
    return 0n;
  }
  const kept = (acquisitionMinor * BigInt(Math.max(months, 0))) / BigInt(capMonths);
  // bigint division truncates toward zero; acquisitions are never negative.
  return acquisitionMinor - kept;
}

/** Policy year of `month` for a policy that started in `start` (1 in the first twelve months). */
export function policyYear(start: string, month: string): number {
  return Math.floor(monthsBetween(start, month) / 12) + 1;
}

/** First day of the month after `month` (`YYYY-MM-01`). */
export function nextMonthStart(month: string): string {
  const index = monthIndex(month) + 1;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

/** In force at some point of `month` (`YYYY-MM-01`). */
export function inForce(start: string, end: string | null, month: string): boolean {
  return start < nextMonthStart(month) && (end === null || end >= month);
}

/**
 * An instalment falls due in `month` when the policy is in force then, is
 * not single-premium and `month` is a whole number of instalment steps after
 * the start month (docs/04 §2). The missing-payment statement uses the same
 * predicate in SQL.
 */
export function instalmentDue(start: string, end: string | null, frequency: PaymentFrequency, month: string): boolean {
  const n = instalmentsPerYear(frequency);
  if (n === 0 || !inForce(start, end, month)) {
    return false;
  }
  const elapsed = monthsBetween(start, month);
  return elapsed >= 0 && elapsed % (12 / n) === 0;
}
