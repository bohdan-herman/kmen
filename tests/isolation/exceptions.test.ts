import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { describeTableIsolation, setupIsolationWorld } from "../support/isolation";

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

const h = setupIsolationWorld();

describe("exceptions — the assignee decides, never re-owns (SEC-08)", () => {
  it.each([
    ["advisor_id", "advisorId"],
    ["assignee_id", "assigneeId"],
    ["policy_id", "policyId"],
  ] as const)("refuses an assigned advisor changing %s in SQL", async (_column, field) => {
    // The row is advisor A's exception assigned to B; B tries to take it over.
    const { advisorBX, advisorX, orgX, advisorIdB } = h.world();
    const { exceptions, policies } = h.seed();
    const value = { advisorId: advisorIdB, assigneeId: advisorX, policyId: policies.xB }[field];
    const outcome = await h.attempt(advisorBX, orgX, (tx) => tx.exception.updateMany({ where: { id: exceptions.xAssignedToB }, data: { [field]: value } }));
    expect(outcome.ok === false && isPermissionDenied(outcome.error)).toBe(true);
  });

  it("still lets the assignee decide, and a manager re-assign", async () => {
    const { advisorBX, managerX, advisorX, orgX } = h.world();
    const { exceptions } = h.seed();
    const decide = await h.attempt(advisorBX, orgX, (tx) => tx.exception.updateMany({ where: { id: exceptions.xAssignedToB }, data: { note: "Ověřeno", status: "resolved" } }));
    expect(decide).toMatchObject({ ok: true, value: { count: 1 } });
    const assign = await h.attempt(managerX, orgX, (tx) => tx.exception.updateMany({ where: { id: exceptions.xAssignedToB }, data: { assigneeId: advisorX } }));
    expect(assign).toMatchObject({ ok: true, value: { count: 1 } });
  });
});
