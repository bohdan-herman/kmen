import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

const h = setupIsolationWorld();

describe("organizations", () => {
  it("lists only the organisations the user belongs to", async () => {
    const { ownerX, managerX, advisorX, ownerY, outsider, orgX, orgY } = h.world();
    const ids = async (userId: string, orgId: string | null) =>
      h.as(userId, orgId, async (tx) => (await tx.organization.findMany({ select: { id: true } })).map((o) => o.id));

    expect(await ids(ownerX, null)).toEqual([orgX]);
    expect(await ids(advisorX, orgX)).toEqual([orgX]);
    expect(await ids(managerX, null)).toEqual([orgX]);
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
    const { ownerX, managerX, advisorX, orgX } = h.world();
    for (const userId of [managerX, advisorX]) {
      const outcome = await h.attempt(userId, orgX, (tx) =>
        tx.organization.updateMany({ where: { id: orgX }, data: { payoutDayOfMonth: 15 } }),
      );
      expect(outcome).toMatchObject({ ok: true, value: { count: 0 } });
    }
    const byOwner = await h.attempt(ownerX, orgX, (tx) =>
      tx.organization.updateMany({ where: { id: orgX }, data: { payoutDayOfMonth: 12 } }),
    );
    expect(byOwner).toMatchObject({ ok: true, value: { count: 1 } });
  });

  it("never lets the owner change the kind or the creator of the organisation (column privileges)", async () => {
    const { ownerX, managerX, orgX } = h.world();
    for (const data of [{ kind: "demo" as const }, { createdById: managerX }, { expiresAt: null }]) {
      const outcome = await h.attempt(ownerX, orgX, (tx) => tx.organization.updateMany({ where: { id: orgX }, data }));
      expect(!outcome.ok && isPermissionDenied(outcome.error)).toBe(true);
    }
  });

  it("lets only the owner delete the organisation", async () => {
    const { ownerX, managerX, advisorX, orgX } = h.world();
    for (const userId of [managerX, advisorX]) {
      const outcome = await h.attempt(userId, orgX, (tx) => tx.organization.deleteMany({ where: { id: orgX } }));
      expect(outcome).toMatchObject({ ok: true, value: { count: 0 } });
    }
    const byOwner = await h.attempt(ownerX, orgX, (tx) => tx.organization.deleteMany({ where: { id: orgX } }));
    expect(byOwner).toMatchObject({ ok: true, value: { count: 1 } });
  });

  it("does not allow inserting organisations directly", async () => {
    const { ownerX } = h.world();
    const error: unknown = await h
      .as(ownerX, null, (tx) => tx.organization.create({ data: { name: "Sneaky", createdById: ownerX } }))
      .catch((caught: unknown) => caught);
    expect(isPermissionDenied(error)).toBe(true);
  });
});
