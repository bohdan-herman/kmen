import { randomUUID } from "node:crypto";

import type { MemberContext } from "@/server/auth/context";
import type { MemberRole, PrismaClient } from "@/server/db/generated/client";

import { memberCtx } from "../support/contexts";

/**
 * Small organisations of their own for tests that change memberships, so the
 * shared world of the file stays as the other tests expect it. Created as the
 * database owner; `dropOrg` removes the organisation and its users.
 */

export interface QaMember {
  userId: string;
  membershipId: string;
  advisorId: string | null;
  ctx: MemberContext;
}

export interface QaOrg {
  orgId: string;
  name: string;
  houseId: string;
  owner: QaMember;
  members: QaMember[];
  userIds: string[];
}

export async function qaUser(owner: PrismaClient, name: string): Promise<string> {
  const user = await owner.user.create({ data: { name, email: `qa-${randomUUID()}@example.com` } });
  return user.id;
}

/** Adds `userId` to `orgId` with `role`; an advisor gets a new identity named after them unless one is given. */
export async function qaMembership(owner: PrismaClient, org: { orgId: string; name: string }, userId: string, role: MemberRole, advisorId?: string | null): Promise<QaMember> {
  const identity =
    advisorId !== undefined ? advisorId : role === "advisor" ? (await owner.advisor.create({ data: { orgId: org.orgId, displayName: `Poradce ${userId.slice(0, 6)}` } })).id : null;
  const membership = await owner.membership.create({ data: { orgId: org.orgId, userId, role, advisorId: identity } });
  return {
    userId,
    membershipId: membership.id,
    advisorId: identity,
    ctx: memberCtx(userId, org.orgId, role, { membershipId: membership.id, orgName: org.name, ...(identity === null ? {} : { advisorId: identity }) }),
  };
}

/** An organisation with an owner (house identity) and members named by `names` (role per entry). */
export async function qaOrg(owner: PrismaClient, members: readonly { name: string; role: MemberRole }[] = []): Promise<QaOrg> {
  const name = `QA org ${randomUUID().slice(0, 8)}`;
  const ownerId = await qaUser(owner, "QA vlastník");
  const org = await owner.organization.create({ data: { name, createdById: ownerId } });
  const house = await owner.advisor.create({ data: { orgId: org.id, displayName: "Kancelář", isHouse: true } });
  const ref = { orgId: org.id, name };
  const ownerMember = await qaMembership(owner, ref, ownerId, "owner", house.id);
  const others: QaMember[] = [];
  const userIds = [ownerId];
  for (const member of members) {
    const userId = await qaUser(owner, member.name);
    userIds.push(userId);
    others.push(await qaMembership(owner, ref, userId, member.role));
  }
  return { orgId: org.id, name, houseId: house.id, owner: ownerMember, members: others, userIds };
}

export async function dropOrg(owner: PrismaClient, org: QaOrg, extraUsers: readonly string[] = []): Promise<void> {
  await owner.organization.deleteMany({ where: { id: org.orgId } });
  await owner.user.deleteMany({ where: { id: { in: [...org.userIds, ...extraUsers] } } });
}
