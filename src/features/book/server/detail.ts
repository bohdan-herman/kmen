import "server-only";

import { z } from "zod";

import type { NoticeCitation, NoticeRuleDto } from "@/features/legal/citation";
import { loadNoticeRules, sendByMarginDays } from "@/features/legal/server/notice-rules";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { EndReason, ExceptionKind, PaymentFrequency, ProductLine } from "@/server/db/generated/client";
import { withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { dateOf, dayOf, todayInPrague } from "@/shared/calendar-day";
import { minorToNumber } from "@/shared/minor-number";
import { addMonths, monthOf } from "@/shared/period";

import { numberShape } from "../schemas";
import { policyCitation } from "./notice";

/**
 * The policy detail (04-screens §7): facts, the legal citation of its notice
 * dates, commission over the last 12 months, open exceptions and the change
 * history. A colleague's policy (advisors) or another tenant's id answers
 * NOT_FOUND — the page shows 404, never 403 (US-02 demo step 1:35).
 */

export interface PolicyDetailDto {
  id: string;
  version: number;
  policyNumber: string;
  client: { id: string; name: string; kind: "person" | "company" };
  insurerId: string;
  insurerCode: string;
  insurerName: string;
  productLine: ProductLine;
  advisorId: string;
  advisorName: string;
  status: "active" | "ended";
  termKind: "indefinite" | "fixed_auto_renew" | "fixed";
  startDate: string;
  endDate: string | null;
  endReason: EndReason | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  paymentFrequency: PaymentFrequency;
  premiumAnnualMinor: number;
  vehicleCount: number;
  note: string | null;
  noticeDeadline: string | null;
  sendByDate: string | null;
  /** Null for fixed terms and ended policies; `missingRule` when the law table has no rule for the date. */
  citation: NoticeCitation | null;
  missingRule: boolean;
  /** Months with a line or a missing payment: what was expected and what arrived (04 §7, M9 review m14). */
  history: { month: string; receivedMinor: number; expectedMinor: number | null }[];
  openExceptions: { id: string; kind: ExceptionKind; month: string; deltaMinor: number | null }[];
  changes: { action: string; actorName: string | null; at: string; field: string | null }[];
}

const HISTORY_MONTHS = 12;

interface LineMonth {
  period: Date;
  _sum: { amountMinor: bigint | null; expectedAmountMinor: bigint | null };
}

/** Lines per month plus the expected amounts of missing payments, oldest first. */
function mergeMissing(lines: readonly LineMonth[], missing: readonly { period: Date; _sum: { expectedAmountMinor: bigint | null } }[]): PolicyDetailDto["history"] {
  const months = new Map<string, { receivedMinor: bigint; expectedMinor: bigint | null }>();
  for (const row of lines) {
    months.set(monthOf(row.period), { receivedMinor: row._sum.amountMinor ?? 0n, expectedMinor: row._sum.expectedAmountMinor });
  }
  for (const row of missing) {
    const month = monthOf(row.period);
    const current = months.get(month) ?? { receivedMinor: 0n, expectedMinor: null };
    months.set(month, { ...current, expectedMinor: (current.expectedMinor ?? 0n) + (row._sum.expectedAmountMinor ?? 0n) });
  }
  return [...months.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([month, row]) => ({ month, receivedMinor: minorToNumber(row.receivedMinor), expectedMinor: row.expectedMinor === null ? null : minorToNumber(row.expectedMinor) }));
}

const auditDetail = z.object({ field: z.string().max(40).optional() }).catch({});

export async function getPolicyDetail(db: Db, member: MemberContext, rawId: unknown, today = todayInPrague()): Promise<Result<PolicyDetailDto>> {
  const id = z.uuid().safeParse(rawId);
  if (!id.success) {
    return fail("NOT_FOUND");
  }
  const from = addMonths(monthOf(dateOf(today)), -(HISTORY_MONTHS - 1));
  const loaded = await withUserTx(db, member, async (tx) => {
    const policy = await tx.policy.findFirst({
      where: { id: id.data, orgId: member.orgId },
      include: {
        client: { select: { id: true, displayName: true, kind: true } },
        insurer: { select: { shortCode: true, name: true } },
        advisor: { select: { displayName: true } },
      },
    });
    if (policy === null) {
      return null;
    }
    const [rules, margin, history, missing, exceptions, events] = await Promise.all([
      loadNoticeRules(tx),
      sendByMarginDays(tx, member.orgId),
      tx.statementLine.groupBy({
        by: ["period"],
        where: { orgId: member.orgId, policyId: policy.id, period: { gte: dateOf(`${from}-01`) } },
        _sum: { amountMinor: true, expectedAmountMinor: true },
        orderBy: { period: "asc" },
      }),
      // A missing payment has no line: its expected instalment would otherwise not show at all.
      tx.exception.groupBy({
        by: ["period"],
        where: { orgId: member.orgId, policyId: policy.id, kind: "missing_payment", status: { not: "dismissed" }, period: { gte: dateOf(`${from}-01`) } },
        _sum: { expectedAmountMinor: true },
      }),
      tx.exception.findMany({
        where: { orgId: member.orgId, policyId: policy.id, status: "open" },
        select: { id: true, kind: true, period: true, amountDeltaMinor: true },
        orderBy: [{ period: "desc" }, { id: "asc" }],
        take: 10,
      }),
      // Managers read the audit log; for advisors RLS returns nothing.
      tx.auditEvent.findMany({
        where: { orgId: member.orgId, subjectType: "policy", subjectId: policy.id },
        select: { action: true, actorId: true, createdAt: true, detail: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
    ]);
    const actorIds = [...new Set(events.flatMap((event) => (event.actorId === null ? [] : [event.actorId])))];
    const actors = actorIds.length === 0 ? [] : await tx.profile.findMany({ where: { id: { in: actorIds } }, select: { id: true, displayName: true } });
    return { policy, rules, margin, history: mergeMissing(history, missing), exceptions, events, actors };
  });
  if (loaded === null) {
    return fail("NOT_FOUND");
  }
  const { policy, rules, margin, history, exceptions, events, actors } = loaded;
  const names = new Map(actors.map((actor) => [actor.id, actor.displayName]));
  const notice = { termKind: policy.termKind, status: policy.status, currentPeriodEnd: dayOf(policy.currentPeriodEnd) };
  const citation = policyCitation(rules, notice, margin);
  return ok({
    id: policy.id,
    version: policy.version,
    policyNumber: policy.policyNumber,
    client: { id: policy.client.id, name: policy.client.displayName, kind: policy.client.kind },
    insurerId: policy.insurerId,
    insurerCode: policy.insurer.shortCode,
    insurerName: policy.insurer.name,
    productLine: policy.productLine,
    advisorId: policy.advisorId,
    advisorName: policy.advisor.displayName,
    status: policy.status,
    termKind: policy.termKind,
    startDate: dayOf(policy.startDate),
    endDate: policy.endDate === null ? null : dayOf(policy.endDate),
    endReason: policy.endReason,
    currentPeriodStart: dayOf(policy.currentPeriodStart),
    currentPeriodEnd: dayOf(policy.currentPeriodEnd),
    paymentFrequency: policy.paymentFrequency,
    premiumAnnualMinor: minorToNumber(policy.premiumAnnualMinor),
    vehicleCount: policy.vehicleCount,
    note: policy.note,
    noticeDeadline: policy.noticeDeadline === null ? null : dayOf(policy.noticeDeadline),
    sendByDate: policy.sendByDate === null ? null : dayOf(policy.sendByDate),
    citation,
    missingRule: citation === null && policy.status === "active" && policy.termKind !== "fixed",
    history,
    openExceptions: exceptions.map((row) => ({
      id: row.id,
      kind: row.kind,
      month: monthOf(row.period),
      deltaMinor: row.amountDeltaMinor === null ? null : minorToNumber(row.amountDeltaMinor),
    })),
    changes: events.map((event) => ({
      action: event.action,
      actorName: event.actorId === null ? null : (names.get(event.actorId) ?? null),
      at: event.createdAt.toISOString(),
      field: auditDetail.parse(event.detail).field ?? null,
    })),
  });
}

export interface InsurerOptionDto {
  id: string;
  shortCode: string;
  name: string;
  /** The usual shape of this insurer's numbers in the book (`AA-9999999`) and an example, if any. */
  numberShape: string | null;
  numberExample: string | null;
}

export interface AdvisorOptionDto {
  id: string;
  name: string;
}

export interface BookOptionsDto {
  insurers: InsurerOptionDto[];
  advisors: AdvisorOptionDto[];
  noticeRules: NoticeRuleDto[];
  marginDays: number;
}

/** The most common shape among up to 20 recent numbers per insurer (visible to the caller). */
function usualShapes(rows: readonly { insurer_id: string; policy_number: string }[]): Map<string, { shape: string; example: string }> {
  const counts = new Map<string, Map<string, { count: number; example: string }>>();
  for (const row of rows) {
    const shapes = counts.get(row.insurer_id) ?? new Map<string, { count: number; example: string }>();
    const shape = numberShape(row.policy_number);
    const entry = shapes.get(shape) ?? { count: 0, example: row.policy_number };
    entry.count += 1;
    shapes.set(shape, entry);
    counts.set(row.insurer_id, shapes);
  }
  const usual = new Map<string, { shape: string; example: string }>();
  for (const [insurerId, shapes] of counts) {
    const [shape, entry] = [...shapes.entries()].toSorted((a, b) => b[1].count - a[1].count)[0] ?? [];
    if (shape !== undefined && entry !== undefined) {
      usual.set(insurerId, { shape, example: entry.example });
    }
  }
  return usual;
}

/** What the table filters and the policy form offer: insurers, advisors (an advisor: only themselves), notice rules. */
export async function getBookOptions(db: Db, member: MemberContext): Promise<BookOptionsDto> {
  return withUserTx(db, member, async (tx) => {
    const [insurers, advisors, samples, noticeRules, marginDays] = await Promise.all([
      tx.insurer.findMany({ where: { orgId: member.orgId, active: true }, select: { id: true, shortCode: true, name: true }, orderBy: { shortCode: "asc" } }),
      tx.advisor.findMany({
        where: { orgId: member.orgId, active: true, ...(member.role === "advisor" ? { id: member.advisorId ?? "" } : {}) },
        select: { id: true, displayName: true },
        orderBy: [{ isHouse: "desc" }, { displayName: "asc" }],
      }),
      tx.$queryRaw<{ insurer_id: string; policy_number: string }[]>`
        SELECT s.insurer_id::text AS insurer_id, s.policy_number
        FROM (
          SELECT p.insurer_id, p.policy_number,
                 row_number() OVER (PARTITION BY p.insurer_id ORDER BY p.updated_at DESC) AS n
          FROM public.policies p
          WHERE p.org_id = ${member.orgId}::uuid
        ) s
        WHERE s.n <= 20`,
      loadNoticeRules(tx),
      sendByMarginDays(tx, member.orgId),
    ]);
    const shapes = usualShapes(samples);
    return {
      insurers: insurers.map((insurer) => ({
        ...insurer,
        numberShape: shapes.get(insurer.id)?.shape ?? null,
        numberExample: shapes.get(insurer.id)?.example ?? null,
      })),
      advisors: advisors.map((advisor) => ({ id: advisor.id, name: advisor.displayName })),
      noticeRules,
      marginDays,
    };
  });
}
