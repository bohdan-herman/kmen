import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("audit_events", {
  rows: (seed) => seed.auditEvents,
  list: async (tx) => (await tx.auditEvent.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  // Append-only: no UPDATE or DELETE grant (and a trigger behind it).
  update: {
    run: async (tx, id) => (await tx.auditEvent.updateMany({ where: { id }, data: { action: "rewritten" } })).count,
    allowed: {},
  },
  remove: { run: async (tx, id) => (await tx.auditEvent.deleteMany({ where: { id } })).count, allowed: {} },
  // Every member records their own actions, in their own organisation only.
  // `createMany` sends no RETURNING: advisors may write events they cannot read
  // back (RLS applies the SELECT policy to returned rows).
  insert: {
    run: (tx, s) =>
      tx.auditEvent.createMany({ data: [{ orgId: s.orgId, actorId: s.userId, action: "test.event", subjectType: "test" }] }),
    allowed: ["owner", "manager", "advisorA", "advisorB"],
  },
});
