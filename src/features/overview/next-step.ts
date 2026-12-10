import type { IsoMonth } from "@/shared/period";

/**
 * The overview's first sentence and button (04-screens §2): the one thing
 * to do next, in the order the month's work happens — import what arrived,
 * decide the exceptions, chase what is missing, close the period. Isomorphic
 * and pure, so the order is unit-tested.
 */

export type NextStep =
  | { kind: "import"; files: number; month: IsoMonth }
  | { kind: "exceptions"; count: number }
  | { kind: "missing_statements"; missing: number; month: IsoMonth }
  | { kind: "close"; month: IsoMonth; periodId: string }
  | { kind: "upload" };

export interface NextStepFacts {
  insurers: number;
  waitingFiles: number;
  waitingMonth: IsoMonth | null;
  openExceptions: number;
  period: { id: string; month: IsoMonth; statementsReceived: number; statementsExpected: number } | null;
}

/** Null for a brokerage without insurers: the overview shows its first-run steps instead. */
export function nextStep(facts: NextStepFacts): NextStep | null {
  if (facts.insurers === 0) {
    return null;
  }
  if (facts.waitingFiles > 0 && facts.waitingMonth !== null) {
    return { kind: "import", files: facts.waitingFiles, month: facts.waitingMonth };
  }
  if (facts.openExceptions > 0) {
    return { kind: "exceptions", count: facts.openExceptions };
  }
  const { period } = facts;
  if (period === null) {
    return { kind: "upload" };
  }
  if (period.statementsReceived < period.statementsExpected) {
    return { kind: "missing_statements", missing: period.statementsExpected - period.statementsReceived, month: period.month };
  }
  return { kind: "close", month: period.month, periodId: period.id };
}
