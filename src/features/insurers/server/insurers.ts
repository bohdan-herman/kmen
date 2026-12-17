import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { fieldErrorsOf } from "@/shared/field-errors";

import { insurerFieldsSchema, updateInsurerSchema } from "../schemas";

/**
 * Insurers (managers write, every member reads — RLS `insurers_*`). A
 * duplicate code answers CONFLICT on the code field.
 */

export interface InsurerDto {
  id: string;
  name: string;
  shortCode: string;
  statementDayOfMonth: number;
  active: boolean;
  policyCount: number;
}

export async function listInsurers(db: Db, member: MemberContext): Promise<Result<InsurerDto[]>> {
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  const rows = await withUserTx(db, member, (tx) =>
    tx.insurer.findMany({
      where: { orgId: member.orgId },
      select: { id: true, name: true, shortCode: true, statementDayOfMonth: true, active: true, _count: { select: { policies: true } } },
      orderBy: [{ active: "desc" }, { shortCode: "asc" }],
    }),
  );
  return ok(rows.map(({ _count, ...row }) => ({ ...row, policyCount: _count.policies })));
}

function asFailure(error: unknown): Result<never> {
  const code = expectedDbError(error);
  if (code === undefined) {
    throw error;
  }
  return code === "CONFLICT" ? fail("CONFLICT", { shortCode: ["code_taken"] }) : fail(code);
}

export async function createInsurer(db: Db, member: MemberContext, raw: unknown): Promise<Result<{ id: string }>> {
  const parsed = insurerFieldsSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  try {
    const created = await withUserTx(db, member, async (tx) => {
      const insurer = await tx.insurer.create({ data: { orgId: member.orgId, ...parsed.data }, select: { id: true } });
      await recordAudit(tx, member, { action: "insurer.create", subjectType: "insurer", subjectId: insurer.id });
      return insurer;
    });
    return ok({ id: created.id });
  } catch (error) {
    return asFailure(error);
  }
}

export async function updateInsurer(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const parsed = updateInsurerSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  const { id, ...fields } = parsed.data;
  try {
    const count = await withUserTx(db, member, async (tx) => {
      const updated = await tx.insurer.updateMany({ where: { id, orgId: member.orgId }, data: fields });
      if (updated.count === 1) {
        await recordAudit(tx, member, { action: "insurer.update", subjectType: "insurer", subjectId: id });
      }
      return updated.count;
    });
    return count === 1 ? ok(null) : fail("NOT_FOUND");
  } catch (error) {
    return asFailure(error);
  }
}
