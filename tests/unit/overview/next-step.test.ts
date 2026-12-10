import { describe, expect, it } from "vitest";

import { nextStep, type NextStepFacts } from "@/features/overview/next-step";

const PERIOD = { id: "0191f6c2-0000-7000-8000-000000000001", month: "2026-11", statementsReceived: 11, statementsExpected: 11 } as const;
const BASE: NextStepFacts = { insurers: 11, waitingFiles: 0, waitingMonth: null, openExceptions: 0, period: PERIOD };

describe("nextStep (04-screens §2)", () => {
  it("has nothing to suggest before the first insurer: the first-run steps show instead", () => {
    expect(nextStep({ ...BASE, insurers: 0, waitingFiles: 3, waitingMonth: "2026-11" })).toBeNull();
  });

  it("imports waiting statements first", () => {
    expect(nextStep({ ...BASE, waitingFiles: 11, waitingMonth: "2026-11", openExceptions: 247 })).toEqual({ kind: "import", files: 11, month: "2026-11" });
  });

  it("then sends the manager to the open exceptions", () => {
    expect(nextStep({ ...BASE, openExceptions: 68, period: { ...PERIOD, statementsReceived: 9 } })).toEqual({ kind: "exceptions", count: 68 });
  });

  it("then asks for the statements still missing in the period", () => {
    expect(nextStep({ ...BASE, period: { ...PERIOD, statementsReceived: 9 } })).toEqual({ kind: "missing_statements", missing: 2, month: "2026-11" });
  });

  it("offers to close the period at inbox zero with every statement in", () => {
    expect(nextStep(BASE)).toEqual({ kind: "close", month: "2026-11", periodId: PERIOD.id });
  });

  it("asks for statements when every period is closed", () => {
    expect(nextStep({ ...BASE, period: null })).toEqual({ kind: "upload" });
  });

  it("ignores a waiting count without a month", () => {
    expect(nextStep({ ...BASE, waitingFiles: 2 })).toEqual({ kind: "close", month: "2026-11", periodId: PERIOD.id });
  });
});
