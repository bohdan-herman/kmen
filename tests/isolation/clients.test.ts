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
