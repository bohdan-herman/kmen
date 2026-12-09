import { describe, expect, it } from "vitest";

import { clawbackCapMonths, legalRuleOn, noticeDatesFor } from "@/features/legal/server/rules";

import { setupIsolationWorld } from "../support/isolation";

/** Legal rules are read by code and date as any member (ADR 0013); the seed rows come from the migration. */
const h = setupIsolationWorld();

describe("legal rules", () => {
  it("computes notice dates from the rule in force and reads the clawback cap", async () => {
    const dates = await h.as(h.world().advisorX, h.world().orgX, (tx) => noticeDatesFor(tx, "2026-12-31"));
    expect(dates).toEqual({ noticeDeadline: "2026-11-19", sendByDate: "2026-11-11", ruleCode: "CZ-OZ-2807", sourceUrl: expect.stringMatching(/^https:\/\//) });
    expect(await h.as(h.world().managerX, h.world().orgX, (tx) => clawbackCapMonths(tx, "2026-11-30"))).toBe(60);
  });

  it("has no rule before it took effect", async () => {
    expect(await h.as(h.world().managerX, h.world().orgX, (tx) => legalRuleOn(tx, "CZ-ZDPZ-50", "2018-11-30"))).toBeNull();
    expect(await h.as(h.world().managerX, h.world().orgX, (tx) => noticeDatesFor(tx, "2013-12-31"))).toBeNull();
  });
});
