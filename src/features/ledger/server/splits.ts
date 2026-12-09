import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { fail, guarded, ok, type Result } from "@/server/errors";
import { addMonths, monthOf } from "@/shared/period";

import { addSplitInput } from "../schemas";
import { invalidFields } from "./fields";

/**
 * Advisor splits (ADR 0010, roadmap M6.2): effective-dated and append-only —
 * a new split applies from the first day of a month and never rewrites a
 * period that is already closed (its snapshots keep the split they used).
 * Managers only; the house book has no split.
 */

export interface SplitDto {
  splitBp: number;
  effectiveFrom: string;
}

export interface AdvisorSplitsDto {
  advisorId: string;
  name: string;
  /** In force today; null when none was ever set. */
  current: SplitDto | null;
  /** Newest first, including future ones. */
  history: SplitDto[];
}

export interface SplitsDto {
  advisors: AdvisorSplitsDto[];
  /** The first month a new split may start (after the last closed period); null when nothing is closed. */
  earliestMonth: string | null;
}

export async function listSplits(db: Db, member: MemberContext, today = new Date()): Promise<Result<SplitsDto>> {
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  return withUserTx(db, member, async (tx) => {
    const [advisors, lastClosed] = await Promise.all([
      tx.advisor.findMany({
        where: { orgId: member.orgId, isHouse: false },
        orderBy: [{ active: "desc" }, { displayName: "asc" }],
        select: { id: true, displayName: true, splits: { orderBy: { effectiveFrom: "desc" }, select: { splitBp: true, effectiveFrom: true } } },
      }),
      tx.period.findFirst({ where: { orgId: member.orgId, status: "closed" }, orderBy: { month: "desc" }, select: { month: true } }),
    ]);
    const thisMonth = monthOf(today);
    return ok({
      earliestMonth: lastClosed === null ? null : addMonths(monthOf(lastClosed.month), 1),
      advisors: advisors.map((advisor) => {
        const history = advisor.splits.map((split) => ({ splitBp: split.splitBp, effectiveFrom: monthOf(split.effectiveFrom) }));
        return { advisorId: advisor.id, name: advisor.displayName, current: history.find((split) => split.effectiveFrom <= thisMonth) ?? null, history };
      }),
    });
  });
}

export async function addSplit(db: Db, member: MemberContext, input: unknown): Promise<Result<SplitDto>> {
  const parsed = addSplitInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION", invalidFields(parsed.error.issues));
  }
  const { orgId, advisorId, splitBp, effectiveFrom } = parsed.data;
  if (orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  const from = new Date(`${effectiveFrom}-01T00:00:00.000Z`);
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<SplitDto>> => {
      const advisor = await tx.advisor.findFirst({ where: { id: advisorId, orgId, isHouse: false }, select: { id: true } });
      if (advisor === null) {
        return fail("VALIDATION", { advisorId: ["unknown"] });
      }
      // A split dated into a closed period would make its snapshots disagree with a recomputation.
      const closed = await tx.period.count({ where: { orgId, status: { not: "open" }, month: { gte: from } } });
      if (closed > 0) {
        return fail("VALIDATION", { effectiveFrom: ["closed_period"] });
      }
      await tx.advisorSplit.createMany({ data: [{ orgId, advisorId, splitBp, effectiveFrom: from }] });
      await recordAudit(tx, member, { action: "split.add", subjectType: "advisor", subjectId: advisorId, detail: { effectiveFrom } });
      return ok({ splitBp, effectiveFrom });
    }),
  );
}
