import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("normalization_rules", {
  rows: (seed) => seed.normalizationRules,
  list: async (tx) => (await tx.normalizationRule.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  update: {
    run: async (tx, id) => (await tx.normalizationRule.updateMany({ where: { id }, data: { active: false } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  remove: {
    run: async (tx, id) => (await tx.normalizationRule.deleteMany({ where: { id } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  insert: {
    run: (tx, s) =>
      tx.normalizationRule.create({
        data: { orgId: s.orgId, insurerId: s.insurerId, position: 2, op: "uppercase", createdById: s.userId },
      }),
    allowed: ["owner", "manager"],
  },
});
