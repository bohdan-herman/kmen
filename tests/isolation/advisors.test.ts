import { describeTableIsolation } from "../support/isolation";

const ALL = ["xHouse", "xA", "xB"] as const;

describeTableIsolation("advisors", {
  rows: (_seed, world) => ({ xHouse: world.houseX, xA: world.advisorIdA, xB: world.advisorIdB, y: world.houseY }),
  list: async (tx) => (await tx.advisor.findMany({ select: { id: true } })).map((row) => row.id),
  // Names of commission recipients are visible to every member (assignee pickers, payouts).
  read: { owner: ALL, manager: ALL, advisorA: ALL, advisorB: ALL },
  update: {
    run: async (tx, id) => (await tx.advisor.updateMany({ where: { id }, data: { active: true } })).count,
    allowed: { owner: ALL, manager: ALL },
  },
  // No DELETE grant: advisors are deactivated, never deleted (history refers to them).
  remove: { run: async (tx, id) => (await tx.advisor.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) => tx.advisor.create({ data: { orgId: s.orgId, displayName: "Nový poradce" } }),
    allowed: ["owner", "manager"],
  },
});
