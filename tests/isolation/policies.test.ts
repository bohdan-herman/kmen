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
