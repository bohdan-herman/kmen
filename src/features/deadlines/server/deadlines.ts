import "server-only";

import type { NoticeCitation } from "@/features/legal/citation";
import { noticeCitation, noticeRuleCodeFor } from "@/features/legal/citation";
import { addDays } from "@/features/legal/dates";
import { loadNoticeRules, sendByMarginDays } from "@/features/legal/server/notice-rules";
import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { ProductLine } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { dateOf, dayOf, todayInPrague } from "@/shared/calendar-day";
import { fieldErrorsOf } from "@/shared/field-errors";
import { addMonths, monthOf, type IsoMonth } from "@/shared/period";

import { type DeadlineActionInput, deadlineActionSchema, deadlineFilterSchema, type DeadlineKind, SUBJECT_PATTERNS } from "../schemas";

/**
 * Deadlines (US-50, 04-screens §10): computed from the book, the insurers'
 * statement days and the payout day — nothing is stored until someone acts.
 * `deadline_actions` keeps done / snoozed / assigned / note per subject. RLS
 * limits an advisor to their own book's items (and items assigned to them);
 * statement and payout items are managed by managers, the payout day is
 * shown to everyone.
 */

/** How far ahead the list looks (two weeks of sections plus "later"). */
const HORIZON_DAYS = 56;
/** Notice windows stay listed this long after the send-by date, as overdue. */
const OVERDUE_KEEP_DAYS = 21;
/** A storno usually arrives within two statements after the policy ended. */
const CLAWBACK_EXPECTED_DAYS = 60;
/** The statement library's grace before "overdue" (statements/cell-state). */
const STATEMENT_GRACE_DAYS = 3;

export interface DeadlineItemDto {
  key: string;
  kind: DeadlineKind;
  subjectKey: string;
  dueOn: string;
  status: "open" | "done" | "snoozed" | "dismissed";
  snoozedUntil: string | null;
  note: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  /** Null until someone acted on the deadline. */
  version: number | null;
  advisorId: string | null;
  advisorName: string | null;
  policyId: string | null;
  policyNumber: string | null;
  clientName: string | null;
  insurerCode: string | null;
  insurerName: string | null;
  productLine: ProductLine | null;
  /** Renewal: when the notice must arrive; statement/payout: the month it is about. */
  noticeDeadline: string | null;
  /** Renewal: the day the current period ends, i.e. the policy renews without a notice. */
  renewsOn: string | null;
  month: string | null;
  citation: NoticeCitation | null;
  missingRule: boolean;
  canAct: boolean;
}

export interface DeadlinesDto {
  today: string;
  items: DeadlineItemDto[];
  /** Members a manager can assign to. */
  assignees: { id: string; name: string }[];
  advisors: { id: string; name: string }[];
}

/** Day the statement for `month` is overdue: the insurer's day in the next month (clamped) plus the grace. */
export function statementDueDay(month: IsoMonth, statementDay: number): string {
  const next = addMonths(month, 1);
  const [year = 0, monthNumber = 1] = next.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return addDays(`${next}-${String(Math.min(statementDay, lastDay)).padStart(2, "0")}`, STATEMENT_GRACE_DAYS);
}

/** The next payout: the payout day of this month pays last month; after it, next month's pays this month. */
export function nextPayout(today: string, payoutDay: number): { month: IsoMonth; dueOn: string } {
  const current = today.slice(0, 7) as IsoMonth;
  const dueThisMonth = `${current}-${String(payoutDay).padStart(2, "0")}`;
  if (today <= dueThisMonth) {
    return { month: addMonths(current, -1), dueOn: dueThisMonth };
  }
  return { month: current, dueOn: `${addMonths(current, 1)}-${String(payoutDay).padStart(2, "0")}` };
}

type Base = Omit<DeadlineItemDto, "key" | "status" | "snoozedUntil" | "note" | "assigneeId" | "assigneeName" | "version" | "canAct">;

const EMPTY: Omit<Base, "kind" | "subjectKey" | "dueOn"> = {
  advisorId: null,
  advisorName: null,
  policyId: null,
  policyNumber: null,
  clientName: null,
  insurerCode: null,
  insurerName: null,
  productLine: null,
  noticeDeadline: null,
  renewsOn: null,
  month: null,
  citation: null,
  missingRule: false,
};

async function renewalItems(tx: Tx, member: MemberContext, today: string, margin: number): Promise<Base[]> {
  const rules = await loadNoticeRules(tx);
  const policies = await tx.policy.findMany({
    where: {
      orgId: member.orgId,
      status: "active",
      termKind: { not: "fixed" },
      sendByDate: { gte: dateOf(addDays(today, -OVERDUE_KEEP_DAYS)), lte: dateOf(addDays(today, HORIZON_DAYS)) },
    },
    select: {
      id: true,
      policyNumber: true,
      productLine: true,
      termKind: true,
      currentPeriodEnd: true,
      noticeDeadline: true,
      sendByDate: true,
      advisorId: true,
      advisor: { select: { displayName: true } },
      client: { select: { displayName: true } },
      insurer: { select: { shortCode: true, name: true } },
    },
    orderBy: [{ sendByDate: "asc" }, { id: "asc" }],
    take: 2_000,
  });
  return policies.flatMap((policy) => {
    if (policy.sendByDate === null) {
      return [];
    }
    const periodEnd = dayOf(policy.currentPeriodEnd);
    const code = noticeRuleCodeFor(policy.termKind);
    const citation = code === null ? null : noticeCitation(rules, code, periodEnd, margin);
    return [
      {
        ...EMPTY,
        kind: "renewal_notice" as const,
        subjectKey: `policy:${policy.id}:${periodEnd}`,
        dueOn: dayOf(policy.sendByDate),
        advisorId: policy.advisorId,
        advisorName: policy.advisor.displayName,
        policyId: policy.id,
        policyNumber: policy.policyNumber,
        clientName: policy.client.displayName,
        insurerCode: policy.insurer.shortCode,
        insurerName: policy.insurer.name,
        productLine: policy.productLine,
        noticeDeadline: policy.noticeDeadline === null ? null : dayOf(policy.noticeDeadline),
        renewsOn: periodEnd,
        citation,
        missingRule: citation === null,
      },
    ];
  });
}

/**
 * Ended policies whose storno has not arrived. The wait ends when the storno
 * line arrives or when the month it was due in is closed: a closed month
 * will never carry it, so the item leaves the deadlines (M9 review M4).
 */
async function clawbackItems(tx: Tx, member: MemberContext, today: string): Promise<Base[]> {
  const lastClosed = await tx.period.findFirst({ where: { orgId: member.orgId, status: "closed" }, orderBy: { month: "desc" }, select: { month: true } });
  const closedThrough = lastClosed === null ? null : monthOf(lastClosed.month);
  const ended = await tx.policy.findMany({
    where: {
      orgId: member.orgId,
      status: "ended",
      endReason: { not: "expiry" },
      endDate: { gte: dateOf(addDays(today, -120)), lte: dateOf(today) },
    },
    select: {
      id: true,
      policyNumber: true,
      productLine: true,
      endDate: true,
      advisorId: true,
      advisor: { select: { displayName: true } },
      client: { select: { displayName: true } },
      insurer: { select: { shortCode: true, name: true } },
    },
    take: 1_000,
  });
  if (ended.length === 0) {
    return [];
  }
  const withStorno = await tx.statementLine.groupBy({
    by: ["policyId"],
    where: { orgId: member.orgId, kind: "clawback", policyId: { in: ended.map((policy) => policy.id) } },
  });
  const seen = new Set(withStorno.map((row) => row.policyId));
  return ended.flatMap((policy) => {
    if (policy.endDate === null || seen.has(policy.id)) {
      return [];
    }
    const endDate = dayOf(policy.endDate);
    const dueOn = addDays(endDate, CLAWBACK_EXPECTED_DAYS);
    if (closedThrough !== null && dueOn.slice(0, 7) <= closedThrough) {
      return [];
    }
    return [
      {
        ...EMPTY,
        kind: "clawback_expected" as const,
        subjectKey: `clawback:${policy.id}:${endDate}`,
        dueOn,
        advisorId: policy.advisorId,
        advisorName: policy.advisor.displayName,
        policyId: policy.id,
        policyNumber: policy.policyNumber,
        clientName: policy.client.displayName,
        insurerCode: policy.insurer.shortCode,
        insurerName: policy.insurer.name,
        productLine: policy.productLine,
      },
    ];
  });
}

/** Statements of the last two months not yet received, from a week before they are due. */
async function statementItems(tx: Tx, member: MemberContext, today: string): Promise<Base[]> {
  const current = today.slice(0, 7) as IsoMonth;
  const months = [addMonths(current, -2), addMonths(current, -1)];
  const [insurers, files] = await Promise.all([
    tx.insurer.findMany({ where: { orgId: member.orgId, active: true }, select: { id: true, shortCode: true, name: true, statementDayOfMonth: true, createdAt: true } }),
    tx.statementFile.findMany({
      where: { orgId: member.orgId, status: { not: "discarded" }, period: { in: months.map((month) => dateOf(`${month}-01`)) } },
      select: { insurerId: true, period: true },
    }),
  ]);
  const received = new Set(files.map((file) => `${file.insurerId}:${monthOf(file.period)}`));
  return insurers.flatMap((insurer) =>
    months.flatMap((month) => {
      const dueOn = statementDueDay(month, insurer.statementDayOfMonth);
      const added = monthOf(insurer.createdAt);
      if (received.has(`${insurer.id}:${month}`) || month < added || addDays(dueOn, -7) > today) {
        return [];
      }
      return [{ ...EMPTY, kind: "statement_overdue" as const, subjectKey: `insurer:${insurer.id}:${month}`, dueOn, insurerCode: insurer.shortCode, insurerName: insurer.name, month }];
    }),
  );
}

export async function listDeadlines(db: Db, member: MemberContext, rawFilter: unknown, today = todayInPrague()): Promise<DeadlinesDto> {
  const filter = deadlineFilterSchema.parse(rawFilter);
  const isManager = member.role !== "advisor";
  return withUserTx(db, member, async (tx) => {
    const [org, margin, advisor, period] = await Promise.all([
      tx.organization.findUnique({ where: { id: member.orgId }, select: { payoutDayOfMonth: true } }),
      sendByMarginDays(tx, member.orgId),
      tx.advisor.findFirst({ where: { orgId: member.orgId, isHouse: false }, select: { id: true } }),
      tx.period.findFirst({ where: { orgId: member.orgId }, select: { month: true } }),
    ]);
    // RLS hides the organisation from anyone who is not its member.
    if (org === null) {
      return { today, items: [], assignees: [], advisors: [] };
    }
    const [renewals, clawbacks, statements, actions, members, advisors] = await Promise.all([
      renewalItems(tx, member, today, margin),
      clawbackItems(tx, member, today),
      isManager ? statementItems(tx, member, today) : Promise.resolve([]),
      tx.deadlineAction.findMany({
        where: { orgId: member.orgId, OR: [{ status: { not: "done" } }, { completedAt: { gte: dateOf(`${today.slice(0, 7)}-01`) } }] },
        select: { id: true, kind: true, subjectKey: true, status: true, snoozedUntil: true, note: true, assigneeId: true, version: true, assignee: { select: { displayName: true } } },
        take: 5_000,
      }),
      isManager
        ? tx.membership.findMany({ where: { orgId: member.orgId }, select: { userId: true, profile: { select: { displayName: true } } }, orderBy: { createdAt: "asc" } })
        : Promise.resolve([]),
      isManager
        ? tx.advisor.findMany({ where: { orgId: member.orgId, active: true }, select: { id: true, displayName: true }, orderBy: [{ isHouse: "desc" }, { displayName: "asc" }] })
        : Promise.resolve([]),
    ]);
    // The payout day matters only once someone is paid out and there is a month to pay (M9 re-check R8).
    const payout = nextPayout(today, org.payoutDayOfMonth);
    const payoutItems: Base[] =
      advisor === null || period === null ? [] : [{ ...EMPTY, kind: "payout_due", subjectKey: `payout:${payout.month}`, dueOn: payout.dueOn, month: payout.month }];
    const byKey = new Map(actions.map((action) => [`${action.kind}|${action.subjectKey}`, action]));
    const computed = [...renewals, ...clawbacks, ...statements, ...payoutItems];
    // Done before this month: finished and off the list, not open again with no version (QA-40).
    const doneEarlier = await tx.deadlineAction.findMany({
      where: { orgId: member.orgId, status: "done", completedAt: { lt: dateOf(`${today.slice(0, 7)}-01`) }, subjectKey: { in: computed.map((item) => item.subjectKey) } },
      select: { kind: true, subjectKey: true },
    });
    const finished = new Set(doneEarlier.map((action) => `${action.kind}|${action.subjectKey}`));
    const items = computed.filter((item) => !finished.has(`${item.kind}|${item.subjectKey}`)).map((item): DeadlineItemDto => {
      const action = byKey.get(`${item.kind}|${item.subjectKey}`);
      return {
        ...item,
        key: `${item.kind}|${item.subjectKey}`,
        status: action?.status ?? "open",
        snoozedUntil: action?.snoozedUntil == null ? null : dayOf(action.snoozedUntil),
        note: action?.note ?? null,
        assigneeId: action?.assigneeId ?? null,
        assigneeName: action?.assignee?.displayName ?? null,
        version: action?.version ?? null,
        canAct: isManager || (item.advisorId !== null && item.advisorId === member.advisorId) || action?.assigneeId === member.userId,
      };
    });
    const filtered = items.filter((item) => {
      if (filter.kind !== null && item.kind !== filter.kind) {
        return false;
      }
      if (filter.advisor !== null && item.advisorId !== filter.advisor) {
        return false;
      }
      if (filter.mine) {
        return item.assigneeId === member.userId || (member.advisorId !== null && item.advisorId === member.advisorId);
      }
      return true;
    });
    return {
      today,
      items: filtered,
      assignees: members.map((row) => ({ id: row.userId, name: row.profile.displayName })),
      advisors: advisors.map((row) => ({ id: row.id, name: row.displayName })),
    };
  });
}

interface Subject {
  dueOn: string;
  policyId: string | null;
  insurerId: string | null;
  advisorId: string | null;
}

/** What the subject key names, re-derived on the server (never trusted from the client); null if not visible. */
async function resolveSubject(tx: Tx, member: MemberContext, input: DeadlineActionInput): Promise<Subject | null> {
  const match = SUBJECT_PATTERNS[input.kind].exec(input.subjectKey);
  const [, first = "", second = ""] = match ?? [];
  switch (input.kind) {
    case "renewal_notice":
    case "clawback_expected": {
      // RLS shows an advisor their own book's policies and the policy of an item assigned to them (ADR 0021).
      const policy = await tx.policy.findFirst({ where: { id: first, orgId: member.orgId }, select: { advisorId: true, sendByDate: true, currentPeriodEnd: true, endDate: true } });
      if (policy === null) {
        return null;
      }
      const dueOn = input.kind === "renewal_notice" ? (policy.sendByDate === null ? second : dayOf(policy.sendByDate)) : addDays(second, CLAWBACK_EXPECTED_DAYS);
      return { dueOn, policyId: first, insurerId: null, advisorId: policy.advisorId };
    }
    case "statement_overdue": {
      const insurer = await tx.insurer.findFirst({ where: { id: first, orgId: member.orgId }, select: { statementDayOfMonth: true } });
      return insurer === null ? null : { dueOn: statementDueDay(second as IsoMonth, insurer.statementDayOfMonth), policyId: null, insurerId: first, advisorId: null };
    }
    case "payout_due": {
      const org = await tx.organization.findUnique({ where: { id: member.orgId }, select: { payoutDayOfMonth: true } });
      if (org === null) {
        return null;
      }
      const paid = addMonths(first as IsoMonth, 1);
      return { dueOn: `${paid}-${String(org.payoutDayOfMonth).padStart(2, "0")}`, policyId: null, insurerId: null, advisorId: null };
    }
  }
}

function changesFor(input: DeadlineActionInput, member: MemberContext) {
  switch (input.action.op) {
    case "done":
      return { status: "done" as const, completedById: member.userId, completedAt: new Date(), snoozedUntil: null };
    case "reopen":
      return { status: "open" as const, completedById: null, completedAt: null, snoozedUntil: null };
    case "snooze":
      return { status: "snoozed" as const, snoozedUntil: dateOf(input.action.until) };
    case "assign":
      return { assigneeId: input.action.assigneeId };
    case "note":
      return { note: input.action.note };
  }
}

/**
 * Acts on a deadline: creates its action row on first use, then updates it
 * against the version the user saw (VERSION_CONFLICT otherwise). Advisors act
 * on their own book's items and items assigned to them; statement, payout
 * and assignment are for managers.
 */
export async function actOnDeadline(db: Db, member: MemberContext, raw: unknown, today = todayInPrague()): Promise<Result<{ version: number }>> {
  const parsed = deadlineActionSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  const input = parsed.data;
  const isManager = member.role !== "advisor";
  if (!isManager && (input.kind === "statement_overdue" || input.kind === "payout_due" || input.action.op === "assign")) {
    return fail("FORBIDDEN");
  }
  if (input.action.op === "snooze" && input.action.until <= today) {
    return fail("VALIDATION", { "action.until": ["snooze_future"] });
  }
  try {
    return await withUserTx(db, member, async (tx): Promise<Result<{ version: number }>> => {
      const subject = await resolveSubject(tx, member, input);
      if (subject === null) {
        return fail("NOT_FOUND");
      }
      if (input.action.op === "assign" && input.action.assigneeId !== null) {
        const assignee = await tx.membership.findFirst({ where: { orgId: member.orgId, userId: input.action.assigneeId }, select: { userId: true } });
        if (assignee === null) {
          return fail("VALIDATION", { "action.assigneeId": ["assignee_invalid"] });
        }
      }
      const data = changesFor(input, member);
      const existing = await tx.deadlineAction.findFirst({
        where: { orgId: member.orgId, kind: input.kind, subjectKey: input.subjectKey },
        select: { id: true, version: true, advisorId: true, assigneeId: true },
      });
      let version: number;
      let actionId: string;
      if (existing === null) {
        if (input.version !== null) {
          return fail("VERSION_CONFLICT");
        }
        if (!isManager && subject.advisorId !== member.advisorId) {
          return fail("NOT_FOUND");
        }
        const created = await tx.deadlineAction.create({
          data: { orgId: member.orgId, kind: input.kind, subjectKey: input.subjectKey, dueOn: dateOf(subject.dueOn), policyId: subject.policyId, insurerId: subject.insurerId, advisorId: subject.advisorId, ...data },
          select: { id: true, version: true },
        });
        version = created.version;
        actionId = created.id;
      } else {
        const { count } = await tx.deadlineAction.updateMany({
          where: { id: existing.id, orgId: member.orgId, version: input.version ?? -1 },
          data: { ...data, dueOn: dateOf(subject.dueOn), version: { increment: 1 } },
        });
        if (count === 0) {
          return fail("VERSION_CONFLICT");
        }
        version = (input.version ?? 0) + 1;
        actionId = existing.id;
      }
      await recordAudit(tx, member, { action: `deadline.${input.action.op}`, subjectType: "deadline_action", subjectId: actionId, detail: { kind: input.kind } });
      return ok({ version });
    });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    // Two people acting on a fresh deadline at once: the unique key decides; the loser reloads.
    return fail(code === "CONFLICT" ? "VERSION_CONFLICT" : code);
  }
}
