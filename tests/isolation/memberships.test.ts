import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

const h = setupIsolationWorld();

describe("memberships", () => {
  it("shows the members of the current organisation and the user's own memberships only", async () => {
    const { ownerX, advisorX, orgX, orgY, membershipOwnerX, membershipAdvisorX, membershipOwnerY } = h.world();
    const ids = async (userId: string, orgId: string | null) =>
      h.as(userId, orgId, async (tx) =>
        (await tx.membership.findMany({ select: { id: true }, orderBy: { id: "asc" } })).map((m) => m.id),
      );

    expect(await ids(ownerX, orgX)).toEqual([membershipOwnerX, membershipAdvisorX].toSorted());
    expect(await ids(advisorX, null)).toEqual([membershipAdvisorX]);
    // Claiming org Y as context does not open its member list.
    expect(await ids(advisorX, orgY)).toEqual([membershipAdvisorX]);
    expect(await ids(ownerX, orgY)).not.toContain(membershipOwnerY);
  });

  it("does not let a user change or remove another tenant's members", async () => {
    const { ownerX, orgX, orgY, membershipOwnerY } = h.world();
    for (const orgContext of [orgX, orgY]) {
      const updated = await h.as(ownerX, orgContext, (tx) =>
        tx.membership.updateMany({ where: { id: membershipOwnerY }, data: { role: "advisor" } }),
      );
      const deleted = await h.as(ownerX, orgContext, (tx) => tx.membership.deleteMany({ where: { id: membershipOwnerY } }));
      expect([updated.count, deleted.count]).toEqual([0, 0]);
    }
    expect(await h.owner().membership.findUnique({ where: { id: membershipOwnerY } })).toMatchObject({ role: "owner" });
  });

  it("does not let an advisor change roles in their own organisation", async () => {
    const { advisorX, orgX, membershipAdvisorX } = h.world();
    const updated = await h.as(advisorX, orgX, (tx) =>
      tx.membership.updateMany({ where: { id: membershipAdvisorX }, data: { role: "owner" } }),
    );
    expect(updated.count).toBe(0);
  });

  it("keeps at least one owner in an organisation", async () => {
    const { ownerY, orgY, membershipOwnerY } = h.world();
    await expect(
      h.as(ownerY, orgY, (tx) => tx.membership.update({ where: { id: membershipOwnerY }, data: { role: "manager" } })),
    ).rejects.toThrow(/at least one owner/);
  });

  it("does not allow inserting memberships directly", async () => {
    const { outsider, orgX } = h.world();
    const error: unknown = await h
      .as(outsider, orgX, (tx) => tx.membership.create({ data: { orgId: orgX, userId: outsider, role: "owner" } }))
      .catch((caught: unknown) => caught);
    expect(isPermissionDenied(error)).toBe(true);
  });
});
