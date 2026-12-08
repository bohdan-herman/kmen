import { createHash, randomUUID } from "node:crypto";

import type { PrismaClient } from "@/server/db/generated/client";
import type { UserContext } from "@/server/db/tx";

/**
 * Two tenants and an outsider, created as the owner (bypassing RLS):
 * - org X: `ownerX` (owner, house book), `managerX` (manager), `advisorX`
 *   (advisor A) and `advisorBX` (advisor B);
 * - org Y: `ownerY` (owner, house book);
 * - `outsider`: signed up, member of nothing.
 * Names and e-mails are random so test files can run in parallel against one
 * database.
 */
export interface World {
  ownerX: string;
  managerX: string;
  advisorX: string;
  advisorBX: string;
  ownerY: string;
  outsider: string;
  orgX: string;
  orgY: string;
  /** Advisor identities (commission recipients). */
  houseX: string;
  advisorIdA: string;
  advisorIdB: string;
  houseY: string;
  membershipOwnerX: string;
  membershipManagerX: string;
  membershipAdvisorX: string;
  membershipAdvisorBX: string;
  membershipOwnerY: string;
  /** The open period of both organisations (first day of the month). */
  periodMonth: Date;
  periodX: string;
  periodY: string;
}

export const PERIOD_MONTH = new Date("2026-11-01T00:00:00Z");

async function createUser(owner: PrismaClient, label: string): Promise<string> {
  const user = await owner.user.create({
    data: { name: `Test ${label}`, email: `${label}-${randomUUID()}@example.com` },
  });
  return user.id;
}

export async function createWorld(owner: PrismaClient): Promise<World> {
  const [ownerX, managerX, advisorX, advisorBX, ownerY, outsider] = await Promise.all([
    createUser(owner, "owner-x"),
    createUser(owner, "manager-x"),
    createUser(owner, "advisor-x"),
    createUser(owner, "advisor-b-x"),
    createUser(owner, "owner-y"),
    createUser(owner, "outsider"),
  ]);
  const orgX = await owner.organization.create({ data: { name: "Org X", createdById: ownerX } });
  const orgY = await owner.organization.create({ data: { name: "Org Y", createdById: ownerY } });
  const advisor = (orgId: string, displayName: string, isHouse = false) =>
    owner.advisor.create({ data: { orgId, displayName, isHouse } }).then((row) => row.id);
  const [houseX, advisorIdA, advisorIdB, houseY] = await Promise.all([
    advisor(orgX.id, "Kancelář X", true),
    advisor(orgX.id, "Advisor A"),
    advisor(orgX.id, "Advisor B"),
    advisor(orgY.id, "Kancelář Y", true),
  ]);
  const member = (orgId: string, userId: string, role: "owner" | "manager" | "advisor", advisorId: string | null) =>
    owner.membership.create({ data: { orgId, userId, role, advisorId } }).then((row) => row.id);
  const [membershipOwnerX, membershipManagerX, membershipAdvisorX, membershipAdvisorBX, membershipOwnerY] =
    await Promise.all([
      member(orgX.id, ownerX, "owner", houseX),
      member(orgX.id, managerX, "manager", null),
      member(orgX.id, advisorX, "advisor", advisorIdA),
      member(orgX.id, advisorBX, "advisor", advisorIdB),
      member(orgY.id, ownerY, "owner", houseY),
    ]);
  const period = (orgId: string) => owner.period.create({ data: { orgId, month: PERIOD_MONTH } }).then((row) => row.id);
  const [periodX, periodY] = await Promise.all([period(orgX.id), period(orgY.id)]);
  return {
    ownerX,
    managerX,
    advisorX,
    advisorBX,
    ownerY,
    outsider,
    orgX: orgX.id,
    orgY: orgY.id,
    houseX,
    advisorIdA,
    advisorIdB,
    houseY,
    membershipOwnerX,
    membershipManagerX,
    membershipAdvisorX,
    membershipAdvisorBX,
    membershipOwnerY,
    periodMonth: PERIOD_MONTH,
    periodX,
    periodY,
  };
}

/** Deleting the organisations cascades to every tenant row; users cascade to profiles. */
export async function destroyWorld(owner: PrismaClient, world: World): Promise<void> {
  await owner.organization.deleteMany({ where: { id: { in: [world.orgX, world.orgY] } } });
  await owner.user.deleteMany({
    where: {
      id: { in: [world.ownerX, world.managerX, world.advisorX, world.advisorBX, world.ownerY, world.outsider] },
    },
  });
}

export function contextFor(userId: string, orgId: string | null): UserContext {
  return { userId, orgId, requestId: `test-${randomUUID()}` };
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
