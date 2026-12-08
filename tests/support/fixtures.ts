import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@/server/db/generated/client";
import type { UserContext } from "@/server/db/tx";

/**
 * Two tenants and an outsider, created as the owner (bypassing RLS):
 * - org X: `ownerX` (owner) and `advisorX` (advisor);
 * - org Y: `ownerY` (owner);
 * - `outsider`: signed up, member of nothing.
 * Names are random so test files can run in parallel against one database.
 */
export interface World {
  ownerX: string;
  advisorX: string;
  ownerY: string;
  outsider: string;
  orgX: string;
  orgY: string;
  membershipOwnerX: string;
  membershipAdvisorX: string;
  membershipOwnerY: string;
}

async function createUser(owner: PrismaClient, label: string): Promise<string> {
  const user = await owner.user.create({
    data: { name: `Test ${label}`, email: `${label}-${randomUUID()}@example.com` },
  });
  return user.id;
}

export async function createWorld(owner: PrismaClient): Promise<World> {
  const [ownerX, advisorX, ownerY, outsider] = await Promise.all([
    createUser(owner, "owner-x"),
    createUser(owner, "advisor-x"),
    createUser(owner, "owner-y"),
    createUser(owner, "outsider"),
  ]);
  const orgX = await owner.organization.create({ data: { name: "Org X", createdById: ownerX } });
  const orgY = await owner.organization.create({ data: { name: "Org Y", createdById: ownerY } });
  const [membershipOwnerX, membershipAdvisorX, membershipOwnerY] = await Promise.all([
    owner.membership.create({ data: { orgId: orgX.id, userId: ownerX, role: "owner" } }),
    owner.membership.create({ data: { orgId: orgX.id, userId: advisorX, role: "advisor" } }),
    owner.membership.create({ data: { orgId: orgY.id, userId: ownerY, role: "owner" } }),
  ]);
  return {
    ownerX,
    advisorX,
    ownerY,
    outsider,
    orgX: orgX.id,
    orgY: orgY.id,
    membershipOwnerX: membershipOwnerX.id,
    membershipAdvisorX: membershipAdvisorX.id,
    membershipOwnerY: membershipOwnerY.id,
  };
}

/** Deleting the organisations cascades to memberships; users cascade to profiles. */
export async function destroyWorld(owner: PrismaClient, world: World): Promise<void> {
  await owner.organization.deleteMany({ where: { id: { in: [world.orgX, world.orgY] } } });
  await owner.user.deleteMany({
    where: { id: { in: [world.ownerX, world.advisorX, world.ownerY, world.outsider] } },
  });
}

export function contextFor(userId: string, orgId: string | null): UserContext {
  return { userId, orgId, requestId: `test-${randomUUID()}` };
}
