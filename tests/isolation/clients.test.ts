import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { describeTableIsolation, setupIsolationWorld } from "../support/isolation";

const BOTH = ["xA", "xB"] as const;

describeTableIsolation("clients", {
  rows: (seed) => seed.clients,
  list: async (tx) => (await tx.client.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  update: {
    run: async (tx, id) => (await tx.client.updateMany({ where: { id }, data: { phone: "+420 600 000 000" } })).count,
    allowed: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  },
  remove: {
    run: async (tx, id) => (await tx.client.deleteMany({ where: { id } })).count,
    allowed: { owner: BOTH, manager: BOTH },
    referenced: true,
  },
  insert: {
    run: (tx, s) => tx.client.create({ data: { orgId: s.orgId, advisorId: s.advisorId, kind: "person", displayName: "Nový klient" } }),
    allowed: ["owner", "manager", "advisorA", "advisorB"],
  },
});

const h = setupIsolationWorld();

describe("clients — advisor book boundaries", () => {
  it("does not let an advisor hand a client to a colleague or create one in a colleague's book", async () => {
    const { advisorX, orgX, advisorIdB } = h.world();
    const reassign = await h.attempt(advisorX, orgX, (tx) =>
      tx.client.updateMany({ where: { id: h.seed().clients.xA }, data: { advisorId: advisorIdB } }),
    );
    const createForB = await h.attempt(advisorX, orgX, (tx) =>
      tx.client.create({ data: { orgId: orgX, advisorId: advisorIdB, kind: "person", displayName: "Cizí" } }),
    );
    expect(!reassign.ok && isPermissionDenied(reassign.error)).toBe(true);
    expect(!createForB.ok && isPermissionDenied(createForB.error)).toBe(true);
  });
});

describe("clients — the client of a policy the advisor holds (ADR 0021)", () => {
  it("reads a colleague's client through a policy it holds, never edits it, and loses it with the policy", async () => {
    const { advisorBX, orgX, orgY, advisorIdB } = h.world();
    const { clients, insurers } = h.seed();
    const policy = await h.owner().policy.create({
      data: {
        orgId: orgX,
        clientId: clients.xA,
        insurerId: insurers.x,
        advisorId: advisorIdB,
        productLine: "household",
        policyNumber: "XBOOK-1",
        policyKey: "XBOOK1",
        termKind: "indefinite",
        startDate: new Date("2026-01-01"),
        currentPeriodStart: new Date("2026-01-01"),
        currentPeriodEnd: new Date("2027-01-01"),
        paymentFrequency: "annual",
        premiumAnnualMinor: 500_00n,
      },
    });
    try {
      const read = await h.as(advisorBX, orgX, (tx) => tx.client.findUnique({ where: { id: clients.xA }, select: { id: true } }));
      expect(read).toEqual({ id: clients.xA });
      const edit = await h.attempt(advisorBX, orgX, (tx) => tx.client.updateMany({ where: { id: clients.xA }, data: { phone: "+420 600 000 001" } }));
      expect(edit).toMatchObject({ ok: true, value: { count: 0 } });
      // The org Y client stays out of reach, whatever B holds in X.
      expect(await h.as(advisorBX, orgY, (tx) => tx.client.findMany({ select: { id: true } }))).toEqual([]);
    } finally {
      await h.owner().policy.delete({ where: { id: policy.id } });
    }
    expect(await h.as(advisorBX, orgX, (tx) => tx.client.findUnique({ where: { id: clients.xA }, select: { id: true } }))).toBeNull();
  });
});
