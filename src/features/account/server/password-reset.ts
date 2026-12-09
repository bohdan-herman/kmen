import "server-only";

import { hashPassword } from "better-auth/crypto";
import { z } from "zod";

import type { Db } from "@/server/db/client";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { sha256Hex } from "@/server/security/tokens";
import { oneTimeTokenSchema } from "@/shared/auth/one-time-token";
import { isBreachedPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/shared/auth/password-policy";

export type PasswordResetPreviewDto = { status: "valid"; email: string } | { status: "invalid" };

const resetPasswordInput = z.object({
  token: oneTimeTokenSchema,
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

/**
 * Which account a reset link is for, while it is unused, unexpired and its
 * issuer still owns every organisation of the member (ADR 0017). Runs as the
 * login role through `app.password_reset_preview()`: the visitor is signed
 * out, and knowing the 256-bit token is the capability. Unknown, used and
 * expired links look the same.
 */
export async function previewPasswordReset(db: Db, token: string): Promise<PasswordResetPreviewDto> {
  if (!oneTimeTokenSchema.safeParse(token).success) {
    return { status: "invalid" };
  }
  const [row] = await db.$queryRaw<{ email: string }[]>`SELECT email FROM app.password_reset_preview(${await sha256Hex(token)})`;
  return row === undefined ? { status: "invalid" } : { status: "valid", email: row.email };
}

/**
 * Sets a new password through a reset link: the hash comes from Better Auth's
 * own hasher, and `app.consume_password_reset()` stores it, ends every
 * session of the member, marks the link used and writes the audit event in
 * one transaction. The link is checked before hashing, so invalid links cost
 * no scrypt work.
 */
export async function resetPassword(db: Db, raw: unknown, requestId: string): Promise<Result<null>> {
  const input = resetPasswordInput.safeParse(raw);
  if (!input.success) {
    const tokenInvalid = input.error.issues.some((issue) => issue.path[0] === "token");
    return tokenInvalid ? fail("RESET_LINK_INVALID") : fail("VALIDATION", { password: ["length"] });
  }
  const { token, password } = input.data;
  if (isBreachedPassword(password)) {
    return fail("VALIDATION", { password: ["breached"] });
  }
  if ((await previewPasswordReset(db, token)).status !== "valid") {
    return fail("RESET_LINK_INVALID");
  }
  const passwordHash = await hashPassword(password);
  try {
    await db.$queryRaw`SELECT app.consume_password_reset(${await sha256Hex(token)}, ${passwordHash}, ${requestId})`;
    return ok(null);
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}
