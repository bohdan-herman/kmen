import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { describeTableIsolation, setupIsolationWorld } from "../support/isolation";

const BOTH = ["xA", "xB"] as const;

describeTableIsolation("policies", {
  rows: (seed) => seed.policies,
  list: async (tx) => (await tx.policy.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  update: {
    run: async (tx, id) => (await tx.policy.updateMany({ where: { id }, data: { note: "Poznámka" } })).count,
    allowed: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  },
  remove: {
    run: async (tx, id) => (await tx.policy.deleteMany({ where: { id } })).count,
    allowed: { owner: BOTH, manager: BOTH },
    referenced: true,
  },
  insert: {
    run: (tx, s) =>
      tx.policy.create({
        data: {
          orgId: s.orgId,
          clientId: s.clientId,
          insurerId: s.insurerId,
          advisorId: s.advisorId,
          productLine: "household",
          policyNumber: "N-1",
          policyKey: "N1",
          termKind: "indefinite",
          startDate: new Date("2026-01-01"),
          currentPeriodStart: new Date("2026-01-01"),
          currentPeriodEnd: new Date("2027-01-01"),
          paymentFrequency: "annual",
          premiumAnnualMinor: 500_00n,
        },
      }),
    allowed: ["owner", "manager", "advisorA", "advisorB"],
  },
});

const h = setupIsolationWorld();

describe("policies — advisor book boundaries (threat model, abuse case 1)", () => {
  it("does not let an advisor attribute a colleague's policy to themselves or hand their own away", async () => {
    const { advisorX, orgX, advisorIdA, advisorIdB } = h.world();
    const takeColleagues = await h.attempt(advisorX, orgX, (tx) =>
      tx.policy.updateMany({ where: { id: h.seed().policies.xB }, data: { advisorId: advisorIdA } }),
    );
    const handOwnAway = await h.attempt(advisorX, orgX, (tx) =>
      tx.policy.updateMany({ where: { id: h.seed().policies.xA }, data: { advisorId: advisorIdB } }),
    );
    expect(takeColleagues).toMatchObject({ ok: true, value: { count: 0 } });
    expect(!handOwnAway.ok && isPermissionDenied(handOwnAway.error)).toBe(true);
  });

  it("answers a colleague's policy id with nothing, as the page answers 404", async () => {
    const { advisorX, orgX } = h.world();
    expect(await h.as(advisorX, orgX, (tx) => tx.policy.findUnique({ where: { id: h.seed().policies.xB } }))).toBeNull();
  });
});

describe("policies — a deadline assigned to a colleague (ADR 0021)", () => {
  it("lets the assignee read the policy of the assigned deadline, never change it, and only while assigned", async () => {
    const { advisorX, orgX, advisorIdB } = h.world();
    const { policies } = h.seed();
    const readAsA = () => h.as(advisorX, orgX, (tx) => tx.policy.findUnique({ where: { id: policies.xB }, select: { id: true } }));
    expect(await readAsA()).toBeNull();
    const action = await h.owner().deadlineAction.create({
      data: { orgId: orgX, kind: "renewal_notice", subjectKey: `policy:${policies.xB}:2031-01-01`, dueOn: new Date("2026-11-20"), policyId: policies.xB, advisorId: advisorIdB, assigneeId: advisorX },
    });
    try {
      expect(await readAsA()).toEqual({ id: policies.xB });
      const edit = await h.attempt(advisorX, orgX, (tx) => tx.policy.updateMany({ where: { id: policies.xB }, data: { note: "Cizí" } }));
      expect(edit).toMatchObject({ ok: true, value: { count: 0 } });
      await h.owner().deadlineAction.update({ where: { id: action.id }, data: { assigneeId: null } });
      expect(await readAsA()).toBeNull();
    } finally {
      await h.owner().deadlineAction.delete({ where: { id: action.id } });
    }
  });
});

describe("policies — writes that would grant a read stay in the writer's book (SEC-22)", () => {
  it("refuses an advisor moving their own policy to a colleague's client; keeps it for a manager", async () => {
    const { advisorX, managerX, orgX } = h.world();
    const { policies, clients } = h.seed();
    const asAdvisor = await h.attempt(advisorX, orgX, (tx) => tx.policy.updateMany({ where: { id: policies.xA }, data: { clientId: clients.xB } }));
    expect(!asAdvisor.ok && isPermissionDenied(asAdvisor.error)).toBe(true);
    const asManager = await h.attempt(managerX, orgX, (tx) => tx.policy.updateMany({ where: { id: policies.xA }, data: { clientId: clients.xB } }));
    expect(asManager).toMatchObject({ ok: true, value: { count: 1 } });
  });

  it("lets an advisor keep editing their policy of a colleague's client while the client stays", async () => {
    const { advisorX, orgX } = h.world();
    const { policies, clients } = h.seed();
    await h.owner().policy.update({ where: { id: policies.xA }, data: { clientId: clients.xB } });
    try {
      const edit = await h.attempt(advisorX, orgX, (tx) => tx.policy.updateMany({ where: { id: policies.xA }, data: { note: "Vlastní smlouva" } }));
      expect(edit).toMatchObject({ ok: true, value: { count: 1 } });
    } finally {
      await h.owner().policy.update({ where: { id: policies.xA }, data: { clientId: clients.xA } });
    }
  });
});
