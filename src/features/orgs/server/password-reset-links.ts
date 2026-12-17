import "server-only";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { randomToken, sha256Hex } from "@/server/security/tokens";

import { membershipIdInput } from "../schemas";

/** Where a reset link points; the token rides in the fragment (ADR 0017). */
export const PASSWORD_RESET_PATH = "/reset-password";

export interface IssuedResetLinkDto {
  /** Shown once to the owner; only its SHA-256 is stored. */
  url: string;
  expiresAt: Date;
}

/**
 * Creates a single-use, 24-hour password reset link for another member
 * (04-screens §11.1, ADR 0017). `app.issue_password_reset()` decides: the
 * caller owns this organisation and every organisation the member belongs
 * to. The token sits in the URL fragment, which browsers never send to a
 * server, so it cannot reach request logs or a Referer header.
 */
export async function issuePasswordResetLink(db: Db, member: MemberContext, raw: unknown, appUrl: string): Promise<Result<IssuedResetLinkDto>> {
  const input = membershipIdInput.safeParse(raw);
  if (!input.success) {
    return fail("VALIDATION");
  }
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  try {
    const expiresAt = await withUserTx(db, member, async (tx) => {
      const target = await tx.membership.findFirst({
        where: { id: input.data.membershipId, orgId: member.orgId },
        select: { userId: true },
      });
      if (target === null) {
        return null;
      }
      const [row] = await tx.$queryRaw<{ link_expires_at: Date }[]>`
        SELECT link_expires_at FROM app.issue_password_reset(${target.userId}::uuid, ${tokenHash})`;
      return row?.link_expires_at ?? null;
    });
    if (expiresAt === null) {
      return fail("NOT_FOUND");
    }
    const url = new URL(PASSWORD_RESET_PATH, appUrl);
    url.hash = token;
    return ok({ url: url.toString(), expiresAt });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}
