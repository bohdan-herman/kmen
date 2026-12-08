import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("insurers", {
  rows: (seed) => seed.insurers,
  list: async (tx) => (await tx.insurer.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: ["x"], advisorA: ["x"], advisorB: ["x"] },
  update: {
    run: async (tx, id) => (await tx.insurer.updateMany({ where: { id }, data: { active: true } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  // No DELETE grant: insurers are deactivated; statements and policies refer to them.
  remove: { run: async (tx, id) => (await tx.insurer.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.insurer.create({ data: { orgId: s.orgId, name: "Nová pojišťovna", shortCode: "NEW", statementDayOfMonth: 5 } }),
    allowed: ["owner", "manager"],
  },
});
