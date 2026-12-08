import { describeTableIsolation } from "../support/isolation";

const BOTH = ["xA", "xB"] as const;

describeTableIsolation("adjustments", {
  rows: (seed) => seed.adjustments,
  list: async (tx) => (await tx.adjustment.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  // A correction is corrected by another adjustment, never edited.
  update: {
    run: async (tx, id) => (await tx.adjustment.updateMany({ where: { id }, data: { reason: "Jinak" } })).count,
    allowed: {},
  },
  remove: { run: async (tx, id) => (await tx.adjustment.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.adjustment.create({
        data: {
          orgId: s.orgId,
          periodId: s.periodId,
          advisorId: s.advisorId,
          amountMinor: -5_00n,
          reason: "Oprava výplaty",
          createdById: s.userId,
        },
      }),
    allowed: ["owner", "manager"],
  },
});
