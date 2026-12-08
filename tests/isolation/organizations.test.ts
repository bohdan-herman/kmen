import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

const h = setupIsolationWorld();

describe("organizations", () => {
  it("lists only the organisations the user belongs to", async () => {
    const { ownerX, advisorX, ownerY, outsider, orgX, orgY } = h.world();
    const ids = async (userId: string, orgId: string | null) =>
      h.as(userId, orgId, async (tx) => (await tx.organization.findMany({ select: { id: true } })).map((o) => o.id));

    expect(await ids(ownerX, null)).toEqual([orgX]);
    expect(await ids(advisorX, orgX)).toEqual([orgX]);
    expect(await ids(ownerY, orgY)).toEqual([orgY]);
    expect(await ids(outsider, null)).toEqual([]);
  });

  it("does not reveal another tenant's organisation by id, even with its id as context", async () => {
    const { ownerX, orgY } = h.world();
    const found = await h.as(ownerX, orgY, (tx) => tx.organization.findUnique({ where: { id: orgY } }));
    expect(found).toBeNull();
  });

  it("does not let a user update or delete another tenant's organisation", async () => {
    const { ownerX, orgX, orgY } = h.world();
    for (const orgContext of [orgX, orgY]) {
      const updated = await h.as(ownerX, orgContext, (tx) =>
        tx.organization.updateMany({ where: { id: orgY }, data: { name: "Taken over" } }),
      );
      const deleted = await h.as(ownerX, orgContext, (tx) => tx.organization.deleteMany({ where: { id: orgY } }));
      expect([updated.count, deleted.count]).toEqual([0, 0]);
    }
    expect(await h.owner().organization.findUnique({ where: { id: orgY } })).toMatchObject({ name: "Org Y" });
  });

  it("lets only the owner update the organisation", async () => {
    const { ownerX, advisorX, orgX } = h.world();
    const byAdvisor = await h.as(advisorX, orgX, (tx) =>
      tx.organization.updateMany({ where: { id: orgX }, data: { payoutDayOfMonth: 15 } }),
    );
    const byOwner = await h.as(ownerX, orgX, (tx) =>
      tx.organization.updateMany({ where: { id: orgX }, data: { payoutDayOfMonth: 12 } }),
    );
    expect([byAdvisor.count, byOwner.count]).toEqual([0, 1]);
  });

  it("does not allow inserting organisations directly", async () => {
    const { ownerX } = h.world();
    const error: unknown = await h
      .as(ownerX, null, (tx) => tx.organization.create({ data: { name: "Sneaky", createdById: ownerX } }))
      .catch((caught: unknown) => caught);
    expect(isPermissionDenied(error)).toBe(true);
  });
});
