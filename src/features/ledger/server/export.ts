import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { type ApiDeps, gateManager, orgIdParam } from "@/server/http/api-gate";
import { contentDisposition, errorResponse, NO_STORE } from "@/server/http/responses";
import { type CsvCell, csvAmount, minorToCsv, toCsv } from "@/shared/csv-safe";
import { monthOf } from "@/shared/period";

import { payoutExportParams } from "../schemas";
import { minor } from "./totals";

/**
 * The payout CSV (US-42, ADR 0010): one row per advisor from the period's
 * snapshots — never recomputed — so the file matches what was closed.
 * Formula-safe cells (T-OUT-02), audited without contents (T-R-01). Czech
 * headers: the file goes to the office's bookkeeping.
 */

const HEADER = ["Poradce", "Období", "Podíl (%)", "Provize", "Storna", "Úpravy", "K výplatě", "Řádků"] as const;

export interface PayoutCsv {
  fileName: string;
  body: string;
  rows: number;
}

function percent(splitBp: number): CsvCell {
  return csvAmount(`${Math.trunc(splitBp / 100)},${String(splitBp % 100).padStart(2, "0")}`);
}

export async function exportPayouts(db: Db, member: MemberContext, input: unknown): Promise<Result<PayoutCsv>> {
  const parsed = payoutExportParams.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (parsed.data.orgId !== member.orgId || member.role === "advisor") {
    return fail("NOT_FOUND");
  }
  const { periodId } = parsed.data;
  return withUserTx(db, member, async (tx): Promise<Result<PayoutCsv>> => {
    const period = await tx.period.findFirst({ where: { id: periodId, orgId: member.orgId }, select: { month: true, status: true } });
    if (period === null) {
      return fail("NOT_FOUND");
    }
    if (period.status !== "closed") {
      return fail("CONFLICT");
    }
    const month = monthOf(period.month);
    const snapshots = await tx.payoutSnapshot.findMany({
      where: { orgId: member.orgId, periodId },
      orderBy: [{ advisor: { isHouse: "asc" } }, { advisor: { displayName: "asc" } }],
      select: {
        splitBp: true,
        grossCommissionMinor: true,
        clawbacksMinor: true,
        adjustmentsMinor: true,
        advisorShareMinor: true,
        lineCount: true,
        advisor: { select: { displayName: true } },
      },
    });
    const rows: CsvCell[][] = snapshots.map((row) => [
      row.advisor.displayName,
      month,
      percent(row.splitBp),
      minorToCsv(minor(row.grossCommissionMinor)),
      minorToCsv(minor(row.clawbacksMinor)),
      minorToCsv(minor(row.adjustmentsMinor)),
      minorToCsv(minor(row.advisorShareMinor)),
      String(row.lineCount),
    ]);
    await recordAudit(tx, member, { action: "payouts.export", subjectType: "period", subjectId: periodId, detail: { rows: rows.length } });
    return ok({ fileName: `vyplaty-${month}.csv`, body: toCsv(HEADER, rows), rows: rows.length });
  });
}

/** `GET /api/exports/payouts/{periodId}?orgId=`: managers only, an attachment that is never cached. */
export async function handlePayoutExport(request: Request, deps: ApiDeps, periodId: string): Promise<Response> {
  const gate = await gateManager(request, deps, orgIdParam(request));
  if (!gate.ok) {
    return gate.response;
  }
  const result = await exportPayouts(deps.db, gate.member, { orgId: orgIdParam(request), periodId });
  if (!result.ok) {
    return errorResponse(result.code);
  }
  return new Response(result.value.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": contentDisposition(result.value.fileName),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
