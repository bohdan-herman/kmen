import "server-only";

import { noticeDatesFor } from "@/features/legal/server/rules";
import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Tx } from "@/server/db/tx";
import { todayInPrague } from "@/shared/calendar-day";

import { addMonths, type DemoBook, insurancePeriod } from "../seed/brokerage";
import { INSURERS } from "../seed/insurers";
import { RULES, TEMPLATES } from "../seed/templates";

/**
 * Writes the demo book (brokerage.ts) into the caller's organisation, as the
 * job's actor under RLS: insurers with their mapping templates and rules,
 * agreements, advisors (reusing those that already exist by name) with their
 * payout splits, clients and policies with their current insurance period and
 * notice dates (legal_rules), and most renewal notices whose send-by date
 * has passed already marked done — a working office has sent them (R2).
 * Returns
 * false when the organisation already has insurers — a redelivered stage
 * never seeds twice.
 */

const BATCH = 1_000;

/** Every eighth past renewal notice stays open, so the demo shows a handful of overdue and missed ones, not hundreds. */
const OPEN_PAST_RENEWAL_EVERY = 8;

/** Advisor payout shares (basis points of the commission); the house accounts pay out nothing. */
const SPLITS: Readonly<Record<string, number>> = {
  "Tomáš Krejčí": 6_000,
  "Lenka Marková": 6_000,
  "Ondřej Svoboda": 5_500,
  "Jana Horáková": 4_000,
};

function date(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

async function inBatches<T>(rows: readonly T[], write: (batch: T[]) => Promise<unknown>): Promise<void> {
  for (let index = 0; index < rows.length; index += BATCH) {
    await write(rows.slice(index, index + BATCH));
  }
}

export async function insertBook(tx: Tx, member: MemberContext, book: DemoBook, today = todayInPrague()): Promise<boolean> {
  const orgId = member.orgId;
  if ((await tx.insurer.count({ where: { orgId } })) > 0) {
    return false;
  }
  const insurerIds = new Map(INSURERS.map((insurer) => [insurer.code, crypto.randomUUID()]));
  await tx.insurer.createMany({
    data: INSURERS.map((insurer) => ({ id: insurerIds.get(insurer.code) ?? "", orgId, name: insurer.name, shortCode: insurer.code, statementDayOfMonth: insurer.statementDay })),
  });
  await tx.mappingTemplate.createMany({
    data: INSURERS.map((insurer) => ({
      orgId,
      insurerId: insurerIds.get(insurer.code) ?? "",
      name: TEMPLATES[insurer.code].name,
      spec: TEMPLATES[insurer.code].spec,
      isDefault: true,
      createdById: member.userId,
    })),
  });
  await tx.normalizationRule.createMany({
    data: INSURERS.flatMap((insurer) =>
      (RULES[insurer.code] ?? []).map((rule, index) => ({
        orgId,
        insurerId: insurerIds.get(insurer.code) ?? "",
        position: index + 1,
        op: rule.op,
        arg: rule.arg,
        createdById: member.userId,
      })),
    ),
  });
  await tx.commissionAgreement.createMany({
    data: book.agreements.map((agreement) => ({
      orgId,
      insurerId: insurerIds.get(agreement.code) ?? "",
      productLine: agreement.productLine,
      effectiveFrom: date(agreement.effectiveFrom),
      effectiveTo: agreement.effectiveTo === null ? null : date(agreement.effectiveTo),
      firstYearRateBp: agreement.firstYearRateBp,
      renewalRateBp: agreement.renewalRateBp,
      acquisitionBp: agreement.acquisitionBp,
      clawbackMethod: agreement.clawbackMethod,
      clawbackWindowMonths: agreement.clawbackWindowMonths,
      legalRuleCode: agreement.legalRuleCode,
    })),
  });

  // The shared demo starts with the advisors its accounts are bound to (app.demo_reset): reuse them by name.
  const existing = new Map(
    (await tx.advisor.findMany({ where: { orgId, displayName: { in: book.advisors.map((advisor) => advisor.name) } }, select: { id: true, displayName: true } })).map((row) => [row.displayName, row.id]),
  );
  const advisorIds = book.advisors.map((advisor) => existing.get(advisor.name) ?? crypto.randomUUID());
  await tx.advisor.createMany({
    data: book.advisors.flatMap((advisor, index) =>
      existing.has(advisor.name) ? [] : [{ id: advisorIds[index] ?? "", orgId, displayName: advisor.name, isHouse: advisor.isHouse }],
    ),
  });
  await tx.advisorSplit.createMany({
    data: book.advisors.flatMap((advisor, index) => {
      const split = SPLITS[advisor.name];
      return split === undefined ? [] : [{ orgId, advisorId: advisorIds[index] ?? "", splitBp: split, effectiveFrom: date("2019-01-01") }];
    }),
  });

  const clientIds = book.clients.map(() => crypto.randomUUID());
  await inBatches(
    book.clients.map((client, index) => ({ id: clientIds[index] ?? "", orgId, advisorId: advisorIds[client.advisor] ?? "", kind: client.kind, displayName: client.name })),
    (data) => tx.client.createMany({ data }),
  );

  // Notice dates come from the legal rule in force at each period's end (ADR 0013); periods end on few distinct days.
  const reference = `${addMonths(book.options.anchor, 1)}-01`;
  const noticeCache = new Map<string, Awaited<ReturnType<typeof noticeDatesFor>>>();
  const noticeFor = async (periodEnd: string, rule: "CZ-OZ-2807" | "CZ-OZ-2803-2") => {
    const cacheKey = `${rule}:${periodEnd}`;
    if (!noticeCache.has(cacheKey)) {
      noticeCache.set(cacheKey, await noticeDatesFor(tx, periodEnd, rule));
    }
    return noticeCache.get(cacheKey) ?? null;
  };
  const policies = [];
  for (const policy of book.policies) {
    const client = book.clients[policy.client];
    const period = insurancePeriod(policy.start, policy.end ?? reference);
    const notice = policy.end === null ? await noticeFor(period.end, policy.termKind === "indefinite" ? "CZ-OZ-2807" : "CZ-OZ-2803-2") : null;
    policies.push({
      id: crypto.randomUUID(),
      orgId,
      clientId: clientIds[policy.client] ?? "",
      insurerId: insurerIds.get(policy.code) ?? "",
      advisorId: advisorIds[client?.advisor ?? 0] ?? "",
      productLine: policy.productLine,
      policyNumber: policy.number,
      policyKey: policy.key,
      status: policy.end === null ? ("active" as const) : ("ended" as const),
      termKind: policy.termKind,
      startDate: date(policy.start),
      endDate: policy.end === null ? null : date(policy.end),
      endReason: policy.endReason,
      currentPeriodStart: date(period.start),
      currentPeriodEnd: date(period.end),
      noticeDeadline: notice === null ? null : date(notice.noticeDeadline),
      sendByDate: notice === null ? null : date(notice.sendByDate),
      paymentFrequency: policy.frequency,
      premiumAnnualMinor: policy.premiumAnnualMinor,
      vehicleCount: policy.vehicles,
    });
  }
  await inBatches(policies, (data) => tx.policy.createMany({ data }));
  await inBatches(pastRenewalsDone(policies, member, today), (data) => tx.deadlineAction.createMany({ data }));
  await recordAudit(tx, member, {
    action: "demo.seed_book",
    subjectType: "organization",
    subjectId: orgId,
    detail: { policies: book.policies.length, clients: book.clients.length, anchor: book.options.anchor },
  });
  return true;
}

interface SeededPolicy {
  id: string;
  orgId: string;
  advisorId: string;
  status: "active" | "ended";
  currentPeriodEnd: Date;
  sendByDate: Date | null;
}

/** Done actions for the renewals whose send-by date is before `today`, except every eighth (by send-by date). */
function pastRenewalsDone(policies: readonly SeededPolicy[], member: MemberContext, today: string) {
  const past = policies
    .filter((policy) => policy.status === "active" && policy.sendByDate !== null && policy.sendByDate < date(today))
    .toSorted((a, b) => (a.sendByDate?.getTime() ?? 0) - (b.sendByDate?.getTime() ?? 0) || a.id.localeCompare(b.id));
  return past.flatMap((policy, index) =>
    index % OPEN_PAST_RENEWAL_EVERY === OPEN_PAST_RENEWAL_EVERY - 1 || policy.sendByDate === null
      ? []
      : [
          {
            orgId: policy.orgId,
            kind: "renewal_notice" as const,
            subjectKey: `policy:${policy.id}:${policy.currentPeriodEnd.toISOString().slice(0, 10)}`,
            dueOn: policy.sendByDate,
            status: "done" as const,
            policyId: policy.id,
            advisorId: policy.advisorId,
            completedById: member.userId,
            completedAt: policy.sendByDate,
          },
        ],
  );
}
