import { describe, expect, it } from "vitest";

import type { Tx } from "@/server/db/tx";

import { isPermissionDenied } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

const h = setupIsolationWorld();

describe("profiles", () => {
  it("is created for every new auth user", async () => {
    const { outsider } = h.world();
    expect(await h.owner().profile.findUnique({ where: { id: outsider } })).toMatchObject({
      displayName: "Test outsider",
      locale: "cs",
      isDemo: false,
    });
  });

  it("shows the user's own profile and colleagues' profiles only", async () => {
    const { ownerX, advisorX, ownerY, outsider, orgX } = h.world();
    const ids = async (userId: string, orgId: string | null) =>
      h.as(userId, orgId, async (tx) => (await tx.profile.findMany({ select: { id: true } })).map((p) => p.id).toSorted());

    expect(await ids(ownerX, orgX)).toEqual([ownerX, advisorX].toSorted());
    expect(await ids(ownerY, null)).toEqual([ownerY]);
    expect(await ids(outsider, null)).toEqual([outsider]);
  });

  it("lets users edit only their own profile", async () => {
    const { ownerX, advisorX, ownerY, orgX } = h.world();
    const own = await h.as(ownerX, orgX, (tx) =>
      tx.profile.updateMany({ where: { id: ownerX }, data: { locale: "en" } }),
    );
    const colleague = await h.as(ownerX, orgX, (tx) =>
      tx.profile.updateMany({ where: { id: advisorX }, data: { displayName: "Renamed" } }),
    );
    const stranger = await h.as(ownerX, orgX, (tx) =>
      tx.profile.updateMany({ where: { id: ownerY }, data: { displayName: "Renamed" } }),
    );
    expect([own.count, colleague.count, stranger.count]).toEqual([1, 0, 0]);
  });

  it("cannot be inserted or deleted through the runtime role", async () => {
    const { ownerX, outsider } = h.world();
    const inserted: unknown = await h
      .as(ownerX, null, (tx) => tx.profile.create({ data: { id: outsider, displayName: "Dup" } }))
      .catch((caught: unknown) => caught);
    const deleted: unknown = await h
      .as(ownerX, null, (tx) => tx.profile.deleteMany({ where: { id: ownerX } }))
      .catch((caught: unknown) => caught);
    expect(isPermissionDenied(inserted)).toBe(true);
    expect(isPermissionDenied(deleted)).toBe(true);
  });

  it("keeps credentials out of reach of the user role", async () => {
    const { ownerX } = h.world();
    const reads = [
      (tx: Tx) => tx.user.findMany({ select: { id: true } }),
      (tx: Tx) => tx.session.findMany({ select: { id: true } }),
      (tx: Tx) => tx.account.findMany({ select: { id: true } }),
    ];
    for (const read of reads) {
      const error: unknown = await h.as(ownerX, null, read).catch((caught: unknown) => caught);
      expect(isPermissionDenied(error)).toBe(true);
    }
  });
});
