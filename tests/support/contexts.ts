import { randomUUID } from "node:crypto";

import type { MemberContext, UserContext } from "@/server/auth/context";
import type { MemberRole } from "@/server/db/generated/client";

export function userCtx(userId: string): UserContext {
  return { userId, requestId: `test-${randomUUID()}` };
}

/**
 * A member context as `requireMembership()` would build it. Tests also forge
 * one (another tenant's org id, a role the user does not have) to prove that
 * the database refuses what the application layer was tricked into allowing.
 */
export function memberCtx(
  userId: string,
  orgId: string,
  role: MemberRole,
  extra: Partial<Pick<MemberContext, "orgName" | "orgKind" | "advisorId" | "membershipId">> = {},
): MemberContext {
  return {
    ...userCtx(userId),
    orgId,
    role,
    orgName: extra.orgName ?? "Org X",
    orgKind: extra.orgKind ?? "standard",
    advisorId: extra.advisorId ?? null,
    membershipId: extra.membershipId ?? randomUUID(),
  };
}
