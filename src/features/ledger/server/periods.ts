import "server-only";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { PeriodStatus } from "@/server/db/generated/enums";
import { type Tx, withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { monthOf } from "@/shared/period";

import { advisorTotals, minor } from "./totals";

/**
 * The periods list and a period's detail (04-screens §9.1–9.2, US-40):
 * managers only. An open period shows a live preview of the payouts; a
 * closed one shows its snapshots, which never change (ADR 0010).
 */

const LIST_LIMIT = 36;
/** Snapshots an adjustment may reference: the last half-year of closed periods. */
const REFERENCE_MONTHS = 6;

export interface PeriodRowDto {
  id: string;
  month: string;
  status: PeriodStatus;
  version: number;
  statementsReceived: number;
  statementsExpected: number;
  lineCount: number;
  matchedCount: number;
  openExceptions: number;
  openExceptionsMinor: number;
  commissionMinor: number;
  clawbacksMinor: number;
  adjustmentCount: number;
  adjustmentsMinor: number;
  /** Sum of the snapshots; null while the period is open. */
  payoutsMinor: number | null;
  closedByName: string | null;
  closedAt: string | null;
}

export interface AdvisorPayoutDto {
  advisorId: string;
  name: string;
  isHouse: boolean;
  splitBp: number;
  grossMinor: number;
  clawbacksMinor: number;
  adjustmentsMinor: number;
  shareMinor: number;
  lineCount: number;
}

export interface AdjustmentDto {
  id: string;
  advisorName: string;
  amountMinor: number;
  reason: string;
  referencesMonth: string | null;
  createdAt: string;
}

export interface PeriodDetailDto {
  period: PeriodRowDto;
  /** The oldest open period is the one that closes next (04-screens §9.1). */
  canClose: boolean;
  earlierOpenMonth: string | null;
  matchingInsurers: string[];
  missingInsurers: string[];
  advisors: AdvisorPayoutDto[];
  adjustments: AdjustmentDto[];
  advisorOptions: { id: string; name: string }[];
  snapshotOptions: { id: string; advisorId: string; month: string }[];
}

interface FactsRow {
  id: string;
  month: Date;
  status: PeriodStatus;
  version: number;
  statements_received: number;
  statements_expected: number;
  line_count: number;
  matched_count: number;
  open_exceptions: number;
  open_exceptions_minor: bigint;
  commission_minor: bigint;
  clawbacks_minor: bigint;
  adjustment_count: number;
  adjustments_minor: bigint;
  payouts_minor: bigint | null;
  closed_by_name: string | null;
  closed_at: Date | null;
}

async function periodFacts(tx: Tx, orgId: string, periodId: string | null): Promise<PeriodRowDto[]> {
  const rows = await tx.$queryRaw<FactsRow[]>`
    SELECT p.id, p.month, p.status, p.version, p.closed_at, pr.display_name AS closed_by_name,
           (SELECT count(DISTINCT i.insurer_id) FROM public.statement_imports i
             WHERE i.org_id = p.org_id AND i.period = p.month AND i.status = 'ready')::int AS statements_received,
           (SELECT count(*) FROM public.insurers n WHERE n.org_id = p.org_id AND n.active)::int AS statements_expected,
           coalesce(l.line_count, 0) AS line_count,
           coalesce(l.matched_count, 0) AS matched_count,
           coalesce(l.commission, 0)::bigint AS commission_minor,
           coalesce(l.clawbacks, 0)::bigint AS clawbacks_minor,
           coalesce(e.open_count, 0) AS open_exceptions,
           coalesce(e.open_minor, 0)::bigint AS open_exceptions_minor,
           coalesce(a.adjustment_count, 0) AS adjustment_count,
           coalesce(a.adjustments, 0)::bigint AS adjustments_minor,
           (SELECT sum(s.advisor_share_minor) FROM public.payout_snapshots s WHERE s.org_id = p.org_id AND s.period_id = p.id)::bigint AS payouts_minor
    FROM public.periods p
    LEFT JOIN public.profiles pr ON pr.id = p.closed_by_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS line_count,
             (count(*) FILTER (WHERE x.match_status = 'matched'))::int AS matched_count,
             sum(x.amount_minor) FILTER (WHERE x.kind <> 'clawback') AS commission,
             sum(x.amount_minor) FILTER (WHERE x.kind = 'clawback') AS clawbacks
      FROM public.statement_lines x WHERE x.org_id = p.org_id AND x.period = p.month
    ) l ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS open_count, sum(abs(coalesce(x.amount_delta_minor, x.expected_amount_minor, x.actual_amount_minor, 0))) AS open_minor
      FROM public.exceptions x WHERE x.org_id = p.org_id AND x.period = p.month AND x.status = 'open'
    ) e ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS adjustment_count, sum(x.amount_minor) AS adjustments
      FROM public.adjustments x WHERE x.org_id = p.org_id AND x.period_id = p.id
    ) a ON true
    WHERE p.org_id = ${orgId}::uuid AND (${periodId}::uuid IS NULL OR p.id = ${periodId}::uuid)
    ORDER BY p.month DESC
    LIMIT ${LIST_LIMIT}`;
  return rows.map((row) => ({
    id: row.id,
    month: monthOf(row.month),
    status: row.status,
    version: row.version,
    statementsReceived: row.statements_received,
    statementsExpected: row.statements_expected,
    lineCount: row.line_count,
    matchedCount: row.matched_count,
    openExceptions: row.open_exceptions,
    openExceptionsMinor: minor(row.open_exceptions_minor),
    commissionMinor: minor(row.commission_minor),
    clawbacksMinor: minor(row.clawbacks_minor),
    adjustmentCount: row.adjustment_count,
    adjustmentsMinor: minor(row.adjustments_minor),
    payoutsMinor: row.payouts_minor === null ? null : minor(row.payouts_minor),
    closedByName: row.closed_by_name,
    closedAt: row.closed_at?.toISOString() ?? null,
  }));
}

function isManager(member: MemberContext): boolean {
  return member.role !== "advisor";
}

export async function listPeriods(db: Db, member: MemberContext): Promise<Result<PeriodRowDto[]>> {
  if (!isManager(member)) {
    return fail("FORBIDDEN");
  }
  return withUserTx(db, member, async (tx) => ok(await periodFacts(tx, member.orgId, null)));
}

/** The period of a month, for links that know only the month (the inbox's "close" link). */
export async function periodIdForMonth(db: Db, member: MemberContext, month: string): Promise<string | null> {
  if (!isManager(member)) {
    return null;
  }
  const row = await withUserTx(db, member, (tx) =>
    tx.period.findFirst({ where: { orgId: member.orgId, month: new Date(`${month}-01T00:00:00.000Z`) }, select: { id: true } }),
  );
  return row?.id ?? null;
}

export async function getPeriodDetail(db: Db, member: MemberContext, periodId: string): Promise<Result<PeriodDetailDto>> {
  if (!isManager(member)) {
    return fail("FORBIDDEN");
  }
  return withUserTx(db, member, async (tx): Promise<Result<PeriodDetailDto>> => {
    const [period] = await periodFacts(tx, member.orgId, periodId);
    if (period === undefined) {
      return fail("NOT_FOUND");
    }
    const month = new Date(`${period.month}-01T00:00:00.000Z`);
    const [earlierOpen, imports, insurers, advisors, adjustments, snapshots, advisorRows] = await Promise.all([
      tx.period.findFirst({ where: { orgId: member.orgId, status: { not: "closed" }, month: { lt: month } }, orderBy: { month: "asc" }, select: { month: true } }),
      tx.statementImport.findMany({
        where: { orgId: member.orgId, period: month, status: { in: ["received", "matching", "ready"] } },
        select: { status: true, insurerId: true },
      }),
      tx.insurer.findMany({ where: { orgId: member.orgId, active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      period.status === "closed" ? snapshotRows(tx, member.orgId, period.id) : liveRows(tx, member.orgId, period.id),
      tx.adjustment.findMany({
        where: { orgId: member.orgId, periodId: period.id },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          amountMinor: true,
          reason: true,
          createdAt: true,
          advisor: { select: { displayName: true } },
          snapshot: { select: { period: { select: { month: true } } } },
        },
      }),
      period.status === "open"
        ? tx.payoutSnapshot.findMany({
            where: { orgId: member.orgId, period: { month: { lt: month, gte: new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - REFERENCE_MONTHS, 1)) } } },
            orderBy: [{ period: { month: "desc" } }, { advisorId: "asc" }],
            select: { id: true, advisorId: true, period: { select: { month: true } } },
          })
        : Promise.resolve([]),
      tx.advisor.findMany({ where: { orgId: member.orgId, active: true }, orderBy: [{ isHouse: "asc" }, { displayName: "asc" }], select: { id: true, displayName: true } }),
    ]);
    const nameOf = new Map(insurers.map((insurer) => [insurer.id, insurer.name]));
    const matching = new Set(imports.filter((row) => row.status !== "ready").map((row) => row.insurerId));
    const present = new Set(imports.map((row) => row.insurerId));
    return ok({
      period,
      canClose: period.status === "open" && earlierOpen === null,
      earlierOpenMonth: earlierOpen === null ? null : monthOf(earlierOpen.month),
      matchingInsurers: [...matching].map((id) => nameOf.get(id) ?? "").filter((name) => name !== ""),
      missingInsurers: insurers.filter((insurer) => !present.has(insurer.id)).map((insurer) => insurer.name),
      advisors,
      adjustments: adjustments.map((row) => ({
        id: row.id,
        advisorName: row.advisor.displayName,
        amountMinor: minor(row.amountMinor),
        reason: row.reason,
        referencesMonth: row.snapshot === null ? null : monthOf(row.snapshot.period.month),
        createdAt: row.createdAt.toISOString(),
      })),
      advisorOptions: advisorRows.map((row) => ({ id: row.id, name: row.displayName })),
      snapshotOptions: snapshots.map((row) => ({ id: row.id, advisorId: row.advisorId, month: monthOf(row.period.month) })),
    });
  });
}

async function liveRows(tx: Tx, orgId: string, periodId: string): Promise<AdvisorPayoutDto[]> {
  const rows = await advisorTotals(tx, orgId, periodId);
  return rows.map((row) => ({
    advisorId: row.advisor_id,
    name: row.display_name,
    isHouse: row.is_house,
    splitBp: row.split_bp,
    grossMinor: minor(row.gross_commission_minor),
    clawbacksMinor: minor(row.clawbacks_minor),
    adjustmentsMinor: minor(row.adjustments_minor),
    shareMinor: minor(row.advisor_share_minor),
    lineCount: row.line_count,
  }));
}

async function snapshotRows(tx: Tx, orgId: string, periodId: string): Promise<AdvisorPayoutDto[]> {
  const rows = await tx.payoutSnapshot.findMany({
    where: { orgId, periodId },
    orderBy: [{ advisor: { isHouse: "asc" } }, { advisor: { displayName: "asc" } }],
    select: {
      advisorId: true,
      splitBp: true,
      grossCommissionMinor: true,
      clawbacksMinor: true,
      adjustmentsMinor: true,
      advisorShareMinor: true,
      lineCount: true,
      advisor: { select: { displayName: true, isHouse: true } },
    },
  });
  return rows.map((row) => ({
    advisorId: row.advisorId,
    name: row.advisor.displayName,
    isHouse: row.advisor.isHouse,
    splitBp: row.splitBp,
    grossMinor: minor(row.grossCommissionMinor),
    clawbacksMinor: minor(row.clawbacksMinor),
    adjustmentsMinor: minor(row.adjustmentsMinor),
    shareMinor: minor(row.advisorShareMinor),
    lineCount: row.lineCount,
  }));
}
