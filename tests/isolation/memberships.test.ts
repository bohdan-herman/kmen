import { describe, expect, it } from "vitest";

import { isPermissionDenied, sqlStateOf } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

const h = setupIsolationWorld();

describe("memberships", () => {
  it("shows the members of the current organisation and the user's own memberships only", async () => {
    const { ownerX, advisorX, orgX, orgY, membershipOwnerX, membershipManagerX, membershipAdvisorX, membershipAdvisorBX, membershipOwnerY } =
      h.world();
    const ids = async (userId: string, orgId: string | null) =>
      h.as(userId, orgId, async (tx) =>
        (await tx.membership.findMany({ select: { id: true }, orderBy: { id: "asc" } })).map((m) => m.id),
      );

    const membersOfX = [membershipOwnerX, membershipManagerX, membershipAdvisorX, membershipAdvisorBX].toSorted();
    expect(await ids(ownerX, orgX)).toEqual(membersOfX);
    expect(await ids(advisorX, orgX)).toEqual(membersOfX);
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

  it("lets only the owner change roles in their own organisation", async () => {
    const { ownerX, managerX, advisorX, orgX, membershipAdvisorX } = h.world();
    for (const userId of [managerX, advisorX]) {
      const outcome = await h.attempt(userId, orgX, (tx) =>
        tx.membership.updateMany({ where: { id: membershipAdvisorX }, data: { role: "manager" } }),
      );
      expect(outcome).toMatchObject({ ok: true, value: { count: 0 } });
    }
    const byOwner = await h.attempt(ownerX, orgX, (tx) =>
      tx.membership.updateMany({ where: { id: membershipAdvisorX }, data: { role: "manager" } }),
    );
    expect(byOwner).toMatchObject({ ok: true, value: { count: 1 } });
  });

  it("never moves a membership to another person or organisation (column privileges)", async () => {
    const { ownerX, outsider, orgX, orgY, membershipAdvisorX } = h.world();
    for (const data of [{ userId: outsider }, { orgId: orgY }]) {
      const outcome = await h.attempt(ownerX, orgX, (tx) =>
        tx.membership.updateMany({ where: { id: membershipAdvisorX }, data }),
      );
      expect(!outcome.ok && isPermissionDenied(outcome.error)).toBe(true);
    }
  });

  it("requires an advisor identity for the advisor role and one from the same organisation", async () => {
    const { ownerX, orgX, membershipManagerX, houseY } = h.world();
    const withoutIdentity = await h.attempt(ownerX, orgX, (tx) =>
      tx.membership.update({ where: { id: membershipManagerX }, data: { role: "advisor" } }),
    );
    const foreignIdentity = await h.attempt(ownerX, orgX, (tx) =>
      tx.membership.update({ where: { id: membershipManagerX }, data: { advisorId: houseY } }),
    );
    expect(!withoutIdentity.ok && sqlStateOf(withoutIdentity.error)).toBe("23514");
    expect(!foreignIdentity.ok && sqlStateOf(foreignIdentity.error)).toBe("23503");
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
