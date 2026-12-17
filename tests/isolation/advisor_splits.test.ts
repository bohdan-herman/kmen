import { describeTableIsolation } from "../support/isolation";

const BOTH = ["xA", "xB"] as const;

describeTableIsolation("advisor_splits", {
  rows: (seed) => seed.advisorSplits,
  list: async (tx) => (await tx.advisorSplit.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  // Effective-dated and insert-only: a change is a new row with a later effective date.
  update: {
    run: async (tx, id) => (await tx.advisorSplit.updateMany({ where: { id }, data: { splitBp: 9000 } })).count,
    allowed: {},
  },
  remove: { run: async (tx, id) => (await tx.advisorSplit.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.advisorSplit.create({
        data: { orgId: s.orgId, advisorId: s.advisorId, splitBp: 4000, effectiveFrom: new Date("2026-12-01") },
      }),
    allowed: ["owner", "manager"],
  },
});
