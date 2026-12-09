import "server-only";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { LineKind } from "@/server/db/generated/enums";
import { type Tx, withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { monthOf } from "@/shared/period";

import { payoutsQuery } from "../schemas";
import { advisorTotals, minor } from "./totals";

/**
 * Advisor payouts (US-41, 04-screens §9.3): an advisor sees their own
 * months — closed ones from the snapshots, open ones as an estimate — and
 * the lines behind a month's total; a manager sees the same per advisor.
 * Another advisor's id is "not found" for an advisor (the query ignores it
 * and RLS would hide the rows anyway).
 */

const MONTHS = 24;
/** One advisor's matched lines in one month; the demo's largest book has ~1,500. */
const LINE_LIMIT = 3_000;

export interface PayoutMonthDto {
  month: string;
  periodId: string;
  closed: boolean;
  shareMinor: number;
}

export interface PayoutLineDto {
  id: string;
  policyNumber: string;
  clientName: string;
  kind: LineKind;
  amountMinor: number;
}

export interface PayoutInsurerDto {
  insurerName: string;
  insurerCode: string;
  totalMinor: number;
  lines: PayoutLineDto[];
}

export interface PayoutMonthDetailDto {
  month: string;
  closed: boolean;
  splitBp: number;
  grossMinor: number;
  clawbacksMinor: number;
  adjustmentsMinor: number;
  shareMinor: number;
  lineCount: number;
  insurers: PayoutInsurerDto[];
  adjustments: { id: string; amountMinor: number; reason: string }[];
  /** True when the month has more lines than the view shows. */
  truncated: boolean;
}

export interface PayoutsDto {
  advisorId: string;
  advisorName: string;
  /** Managers pick the advisor; null for an advisor looking at their own payouts. */
  advisorOptions: { id: string; name: string }[] | null;
  months: PayoutMonthDto[];
  selected: PayoutMonthDetailDto | null;
}

async function monthsOf(tx: Tx, orgId: string, advisorId: string): Promise<PayoutMonthDto[]> {
  const [snapshots, open] = await Promise.all([
    tx.payoutSnapshot.findMany({
      where: { orgId, advisorId },
      orderBy: { period: { month: "desc" } },
      take: MONTHS,
      select: { periodId: true, advisorShareMinor: true, period: { select: { month: true } } },
    }),
    tx.period.findMany({ where: { orgId, status: "open" }, orderBy: { month: "desc" }, take: 3, select: { id: true, month: true } }),
  ]);
  const estimates: PayoutMonthDto[] = [];
  for (const period of open) {
    const [row] = await advisorTotals(tx, orgId, period.id, advisorId);
    if (row !== undefined) {
      estimates.push({ month: monthOf(period.month), periodId: period.id, closed: false, shareMinor: minor(row.advisor_share_minor) });
    }
  }
  return [
    ...estimates,
    ...snapshots.map((row) => ({ month: monthOf(row.period.month), periodId: row.periodId, closed: true, shareMinor: minor(row.advisorShareMinor) })),
  ];
}

async function monthDetail(tx: Tx, orgId: string, advisorId: string, entry: PayoutMonthDto): Promise<PayoutMonthDetailDto | null> {
  const monthDate = new Date(`${entry.month}-01T00:00:00.000Z`);
  const totals = entry.closed
    ? await tx.payoutSnapshot.findFirst({
        where: { orgId, advisorId, periodId: entry.periodId },
        select: { splitBp: true, grossCommissionMinor: true, clawbacksMinor: true, adjustmentsMinor: true, advisorShareMinor: true, lineCount: true },
      })
    : await advisorTotals(tx, orgId, entry.periodId, advisorId).then(([row]) =>
        row === undefined
          ? null
          : {
              splitBp: row.split_bp,
              grossCommissionMinor: row.gross_commission_minor,
              clawbacksMinor: row.clawbacks_minor,
              adjustmentsMinor: row.adjustments_minor,
              advisorShareMinor: row.advisor_share_minor,
              lineCount: row.line_count,
            },
      );
  if (totals === null) {
    return null;
  }
  const [lines, adjustments] = await Promise.all([
    tx.statementLine.findMany({
      where: { orgId, advisorId, period: monthDate, matchStatus: "matched" },
      orderBy: [{ insurerId: "asc" }, { lineNo: "asc" }],
      take: LINE_LIMIT + 1,
      select: {
        id: true,
        kind: true,
        amountMinor: true,
        policyNumberRaw: true,
        clientNameRaw: true,
        insurer: { select: { name: true, shortCode: true } },
        policy: { select: { policyNumber: true, client: { select: { displayName: true } } } },
      },
    }),
    tx.adjustment.findMany({
      where: { orgId, advisorId, periodId: entry.periodId },
      orderBy: { createdAt: "asc" },
      select: { id: true, amountMinor: true, reason: true },
    }),
  ]);
  const byInsurer = new Map<string, PayoutInsurerDto>();
  for (const line of lines.slice(0, LINE_LIMIT)) {
    const group = byInsurer.get(line.insurer.shortCode) ?? { insurerName: line.insurer.name, insurerCode: line.insurer.shortCode, totalMinor: 0, lines: [] };
    group.lines.push({
      id: line.id,
      policyNumber: line.policy?.policyNumber ?? line.policyNumberRaw,
      clientName: line.policy?.client.displayName ?? line.clientNameRaw ?? "",
      kind: line.kind,
      amountMinor: minor(line.amountMinor),
    });
    group.totalMinor += minor(line.amountMinor);
    byInsurer.set(line.insurer.shortCode, group);
  }
  return {
    month: entry.month,
    closed: entry.closed,
    splitBp: totals.splitBp,
    grossMinor: minor(totals.grossCommissionMinor),
    clawbacksMinor: minor(totals.clawbacksMinor),
    adjustmentsMinor: minor(totals.adjustmentsMinor),
    shareMinor: minor(totals.advisorShareMinor),
    lineCount: totals.lineCount,
    insurers: [...byInsurer.values()].toSorted((a, b) => a.insurerName.localeCompare(b.insurerName, "cs")),
    adjustments: adjustments.map((row) => ({ id: row.id, amountMinor: minor(row.amountMinor), reason: row.reason })),
    truncated: lines.length > LINE_LIMIT,
  };
}

export async function getPayouts(db: Db, member: MemberContext, input: unknown): Promise<Result<PayoutsDto>> {
  const parsed = payoutsQuery.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  const manager = member.role !== "advisor";
  if (!manager && member.advisorId === null) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx): Promise<Result<PayoutsDto>> => {
    const options = manager
      ? (
          await tx.advisor.findMany({
            where: { orgId: member.orgId, isHouse: false },
            orderBy: [{ active: "desc" }, { displayName: "asc" }],
            select: { id: true, displayName: true },
          })
        ).map((row) => ({ id: row.id, name: row.displayName }))
      : null;
    const advisorId = manager ? (parsed.data.advisor ?? options?.[0]?.id ?? null) : member.advisorId;
    if (advisorId === null) {
      return fail("NOT_FOUND");
    }
    const advisor = await tx.advisor.findFirst({ where: { id: advisorId, orgId: member.orgId }, select: { id: true, displayName: true } });
    if (advisor === null) {
      return fail("NOT_FOUND");
    }
    const months = await monthsOf(tx, member.orgId, advisor.id);
    const wanted = parsed.data.month;
    const entry = wanted === undefined ? months[0] : months.find((month) => month.month === wanted);
    if (wanted !== undefined && entry === undefined) {
      return fail("NOT_FOUND");
    }
    return ok({
      advisorId: advisor.id,
      advisorName: advisor.displayName,
      advisorOptions: options,
      months,
      selected: entry === undefined ? null : await monthDetail(tx, member.orgId, advisor.id, entry),
    });
  });
}
