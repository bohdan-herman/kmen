import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { type TxLimits, withUserTx } from "@/server/db/tx";
import { fail, guarded, ok, type Result } from "@/server/errors";

import { closePeriodInput } from "../schemas";
import { advisorTotals } from "./totals";

/**
 * Closing a period (US-40, architecture §7.4, ADR 0010). One transaction:
 * lock the period row, check its version and that it is the oldest open
 * one, refuse while statements are still being matched, refuse open
 * exceptions unless the manager chose to write them off, then
 * open → closing, insert one payout snapshot per advisor from the same
 * `advisorTotals` the preview shows, closing → closed. The period row stays
 * locked throughout, so no adjustment slips in between the totals and the
 * snapshots. From then on the database keeps
 * the period, its lines, exceptions, adjustments and snapshots unchanged
 * (migrations `domain_tables` and `ledger_close`).
 */

export interface ClosedPeriodDto {
  periodId: string;
  version: number;
  advisors: number;
  writtenOff: number;
}

interface LockedPeriod {
  id: string;
  month: Date;
  status: string;
  version: number;
}

export async function closePeriod(db: Db, member: MemberContext, input: unknown, limits?: TxLimits): Promise<Result<ClosedPeriodDto>> {
  const parsed = closePeriodInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  const { orgId, periodId, expectedVersion, writeOffOpen } = parsed.data;
  if (orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  return guarded(() =>
    withUserTx(
      db,
      member,
      async (tx): Promise<Result<ClosedPeriodDto>> => {
        const [period] = await tx.$queryRaw<LockedPeriod[]>`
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
        if (period.version !== expectedVersion) {
          return fail("CONFLICT", { expectedVersion: ["stale"] });
        }
        const [earlier, matching] = await Promise.all([
          tx.period.count({ where: { orgId, status: { not: "closed" }, month: { lt: period.month } } }),
          tx.statementImport.count({ where: { orgId, period: period.month, status: { in: ["received", "matching"] } } }),
        ]);
        if (earlier > 0) {
          return fail("CONFLICT", { periodId: ["earlier_open"] });
        }
        if (matching > 0) {
          return fail("CONFLICT", { periodId: ["matching"] });
        }

        let writtenOff = 0;
        if (writeOffOpen) {
          writtenOff = await tx.$executeRaw`
            UPDATE public.exceptions e
            SET status = 'resolved', resolution = 'written_off', resolved_by_id = ${member.userId}::uuid, resolved_at = now(), version = e.version + 1
            WHERE e.org_id = ${orgId}::uuid AND e.period = ${period.month}::date AND e.status = 'open'`;
        } else if ((await tx.exception.count({ where: { orgId, period: period.month, status: "open" } })) > 0) {
          return fail("CONFLICT", { writeOffOpen: ["open_exceptions"] });
        }

        await tx.$executeRaw`UPDATE public.periods SET status = 'closing' WHERE id = ${period.id}::uuid`;
        const totals = await advisorTotals(tx, orgId, period.id);
        await tx.payoutSnapshot.createMany({
          data: totals.map((row) => ({
            orgId,
            periodId: period.id,
            advisorId: row.advisor_id,
            grossCommissionMinor: row.gross_commission_minor,
            clawbacksMinor: row.clawbacks_minor,
            adjustmentsMinor: row.adjustments_minor,
            splitBp: row.split_bp,
            advisorShareMinor: row.advisor_share_minor,
            lineCount: row.line_count,
          })),
        });
        const advisors = totals.length;
        await tx.$executeRaw`
          UPDATE public.periods
          SET status = 'closed', closed_at = now(), closed_by_id = ${member.userId}::uuid, version = version + 1
          WHERE id = ${period.id}::uuid`;
        await recordAudit(tx, member, {
          action: "period.close",
          subjectType: "period",
          subjectId: period.id,
          detail: { advisors, writtenOff, version: period.version + 1 },
        });
        return ok({ periodId: period.id, version: period.version + 1, advisors, writtenOff });
      },
      limits,
    ),
  );
}
