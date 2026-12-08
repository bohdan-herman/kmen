import { describeTableIsolation } from "../support/isolation";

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
