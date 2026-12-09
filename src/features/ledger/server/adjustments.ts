import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { fail, guarded, ok, type Result } from "@/server/errors";

import { createAdjustmentInput } from "../schemas";
import { invalidFields } from "./fields";

/**
 * Adjustments (US-40, ADR 0010): the only way to correct a payout after its
 * period closed — an amount for one advisor in an open period, optionally
 * referencing the snapshot it corrects. Adding one bumps the period's
 * version under the period's row lock, so a close prepared on the old
 * totals comes back as a version conflict (04-screens §9.2).
 */

export interface AdjustmentCreatedDto {
  id: string;
  periodVersion: number;
}

export async function createAdjustment(db: Db, member: MemberContext, input: unknown): Promise<Result<AdjustmentCreatedDto>> {
  const parsed = createAdjustmentInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION", invalidFields(parsed.error.issues));
  }
  const { orgId, periodId, advisorId, amountMinor, reason, referencesSnapshotId } = parsed.data;
  if (orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<AdjustmentCreatedDto>> => {
      const [period] = await tx.$queryRaw<{ id: string; month: Date; status: string; version: number }[]>`
        SELECT p.id, p.month, p.status::text AS status, p.version
        FROM public.periods p
        WHERE p.org_id = ${orgId}::uuid AND p.id = ${periodId}::uuid
        FOR UPDATE`;
      if (period === undefined) {
        return fail("NOT_FOUND");
      }
      if (period.status !== "open") {
        return fail("PERIOD_CLOSED");
      }
      const advisor = await tx.advisor.findFirst({ where: { id: advisorId, orgId }, select: { id: true } });
      if (advisor === null) {
        return fail("VALIDATION", { advisorId: ["unknown"] });
      }
      if (referencesSnapshotId !== undefined) {
        const snapshot = await tx.payoutSnapshot.findFirst({
          where: { id: referencesSnapshotId, orgId, advisorId, period: { month: { lt: period.month } } },
          select: { id: true },
        });
        if (snapshot === null) {
          return fail("VALIDATION", { referencesSnapshotId: ["invalid"] });
        }
      }
      const created = await tx.adjustment.create({
        data: { orgId, periodId: period.id, advisorId, amountMinor: BigInt(amountMinor), reason, referencesSnapshotId: referencesSnapshotId ?? null, createdById: member.userId },
        select: { id: true },
      });
      await tx.$executeRaw`UPDATE public.periods SET version = version + 1 WHERE id = ${period.id}::uuid`;
      await recordAudit(tx, member, {
        action: "adjustment.create",
        subjectType: "adjustment",
        subjectId: created.id,
        detail: { periodId: period.id, referencesSnapshot: referencesSnapshotId !== undefined },
      });
      return ok({ id: created.id, periodVersion: period.version + 1 });
    }),
  );
}
