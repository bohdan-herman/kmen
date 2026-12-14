import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { describeTableIsolation, setupIsolationWorld } from "../support/isolation";

const BOTH = ["xA", "xB"] as const;

describeTableIsolation("deadline_actions", {
  rows: (seed) => seed.deadlineActions,
  list: async (tx) => (await tx.deadlineAction.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  update: {
    run: async (tx, id) => (await tx.deadlineAction.updateMany({ where: { id }, data: { note: "Volat klientovi" } })).count,
    allowed: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  },
  remove: {
    run: async (tx, id) => (await tx.deadlineAction.deleteMany({ where: { id } })).count,
    allowed: { owner: BOTH, manager: BOTH },
  },
  insert: {
    run: (tx, s) =>
      tx.deadlineAction.create({
        data: {
          orgId: s.orgId,
          kind: "renewal_notice",
          subjectKey: `policy:${s.policyId}:new`,
          dueOn: new Date("2026-12-15"),
          policyId: s.policyId,
          advisorId: s.advisorId,
        },
      }),
    allowed: ["owner", "manager", "advisorA", "advisorB"],
  },
});

const h = setupIsolationWorld();

describe("deadline_actions — advisors act, never move an action to another book (SEC-08)", () => {
  it("refuses an advisor changing the advisor or the assignee of their own action in SQL", async () => {
    const { advisorX, advisorBX, orgX, advisorIdB } = h.world();
    const { deadlineActions } = h.seed();
    for (const data of [{ advisorId: advisorIdB }, { assigneeId: advisorBX }]) {
      const outcome = await h.attempt(advisorX, orgX, (tx) => tx.deadlineAction.updateMany({ where: { id: deadlineActions.xA }, data }));
      expect(outcome.ok === false && isPermissionDenied(outcome.error)).toBe(true);
    }
    const manager = await h.attempt(h.world().managerX, orgX, (tx) => tx.deadlineAction.updateMany({ where: { id: deadlineActions.xA }, data: { assigneeId: advisorBX } }));
    expect(manager).toMatchObject({ ok: true, value: { count: 1 } });
  });
});
