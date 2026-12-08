import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("periods", {
  rows: (_seed, world) => ({ x: world.periodX, y: world.periodY }),
  list: async (tx) => (await tx.period.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: ["x"], advisorA: ["x"], advisorB: ["x"] },
  update: {
    run: async (tx, id) => (await tx.period.updateMany({ where: { id }, data: { closedById: null } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  // Periods are never deleted: closed ones carry immutable payouts.
  remove: { run: async (tx, id) => (await tx.period.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) => tx.period.create({ data: { orgId: s.orgId, month: new Date("2026-12-01") } }),
    allowed: ["owner", "manager"],
  },
});
