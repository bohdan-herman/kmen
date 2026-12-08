import { describeTableIsolation } from "../support/isolation";

const ALL = ["xA", "xB", "xAssignedToB"] as const;

describeTableIsolation("exceptions", {
  rows: (seed) => seed.exceptions,
  list: async (tx) => (await tx.exception.findMany({ select: { id: true } })).map((row) => row.id),
  // Advisors read their own book's exceptions and the ones assigned to them;
  // only managers and the assignee may change one.
  read: { owner: ALL, manager: ALL, advisorA: ["xA", "xAssignedToB"], advisorB: ["xB", "xAssignedToB"] },
  update: {
    run: async (tx, id) => (await tx.exception.updateMany({ where: { id }, data: { note: "Prověřit" } })).count,
    allowed: { owner: ALL, manager: ALL, advisorB: ["xAssignedToB"] },
  },
  remove: {
    run: async (tx, id) => (await tx.exception.deleteMany({ where: { id } })).count,
    allowed: { owner: ALL, manager: ALL },
  },
  insert: {
    run: (tx, s) =>
      tx.exception.create({
        data: {
          orgId: s.orgId,
          importId: s.importId,
          insurerId: s.insurerId,
          period: s.periodMonth,
          kind: "duplicate_line",
          groupKey: "duplicate_line:TST",
          dedupeKey: "duplicate_line:new",
          detail: {},
        },
      }),
    allowed: ["owner", "manager"],
  },
});
