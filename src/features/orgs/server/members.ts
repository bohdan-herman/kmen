import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { MemberRole } from "@/server/db/generated/client";
import { withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";

import { membershipIdInput, updateMemberRoleInput } from "../schemas";

export interface MemberDto {
  membershipId: string;
  userId: string;
  displayName: string;
  email: string;
  role: MemberRole;
  advisorName: string | null;
  isHouseAdvisor: boolean;
  isYou: boolean;
}

export interface AdvisorOptionDto {
  id: string;
  displayName: string;
}

export interface MembersPageDto {
  members: MemberDto[];
  /** Commission identities without a login, offered when inviting an advisor. */
  unlinkedAdvisors: AdvisorOptionDto[];
}

const ROLE_ORDER: Record<MemberRole, number> = { owner: 0, manager: 1, advisor: 2 };

/** The members page (owner only, 04-screens §11). */
export async function listMembers(db: Db, member: MemberContext): Promise<Result<MembersPageDto>> {
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  const [memberships, advisors] = await withUserTx(db, member, (tx) =>
    Promise.all([
      tx.membership.findMany({
        where: { orgId: member.orgId },
        select: {
          id: true,
          userId: true,
          role: true,
          profile: { select: { displayName: true, email: true } },
          advisor: { select: { displayName: true, isHouse: true } },
        },
      }),
      tx.advisor.findMany({
        where: { orgId: member.orgId, isHouse: false, active: true, memberships: { none: {} } },
        select: { id: true, displayName: true },
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
      }),
    ]),
  );
  const members = memberships
    .map((row) => ({
      membershipId: row.id,
      userId: row.userId,
      displayName: row.profile.displayName,
      email: row.profile.email,
      role: row.role,
      advisorName: row.advisor?.displayName ?? null,
      isHouseAdvisor: row.advisor?.isHouse ?? false,
      isYou: row.userId === member.userId,
    }))
    .toSorted((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.displayName.localeCompare(b.displayName, "cs"));
  return ok({ members, unlinkedAdvisors: advisors });
}

/**
 * Changes a member's role (owner only). An advisor needs a commission
 * identity; the database keeps at least one owner (LAST_OWNER).
 */
export async function updateMemberRole(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const input = updateMemberRoleInput.safeParse(raw);
  if (!input.success) {
    return fail("VALIDATION");
  }
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  // The shared demo keeps its two accounts until the nightly reset (T-DEMO-02).
  if (member.orgKind === "demo") {
    return fail("DEMO_LOCKED");
  }
  const { membershipId, role } = input.data;
  try {
    const outcome = await withUserTx(db, member, async (tx) => {
      const target = await tx.membership.findFirst({
        where: { id: membershipId, orgId: member.orgId },
        select: { role: true, advisorId: true },
      });
      if (target === null) {
        return "NOT_FOUND" as const;
      }
      if (role === "advisor" && target.advisorId === null) {
        return "VALIDATION" as const;
      }
      await tx.membership.update({ where: { id: membershipId }, data: { role } });
      await recordAudit(tx, member, {
        action: "member.role_change",
        subjectType: "membership",
        subjectId: membershipId,
        detail: { from: target.role, to: role },
      });
      return "UPDATED" as const;
    });
    return outcome === "UPDATED" ? ok(null) : fail(outcome);
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}

/** Removes a member (owner only); the last owner cannot be removed. */
export async function removeMember(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const input = membershipIdInput.safeParse(raw);
  if (!input.success) {
    return fail("VALIDATION");
  }
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  // The shared demo keeps its two accounts until the nightly reset (T-DEMO-02).
  if (member.orgKind === "demo") {
    return fail("DEMO_LOCKED");
  }
  try {
    const removed = await withUserTx(db, member, async (tx) => {
      const { count } = await tx.membership.deleteMany({ where: { id: input.data.membershipId, orgId: member.orgId } });
      if (count === 1) {
        await recordAudit(tx, member, { action: "member.remove", subjectType: "membership", subjectId: input.data.membershipId });
      }
      return count === 1;
    });
    return removed ? ok(null) : fail("NOT_FOUND");
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}
