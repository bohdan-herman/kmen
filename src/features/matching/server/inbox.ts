import "server-only";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { ExceptionResolution, Prisma, ProductLine } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { foldCzech, likeLiteral } from "@/server/search/text";
import { dateOf, todayInPrague } from "@/shared/calendar-day";
import { type NormalizationRule } from "@/shared/policy-key";

import { EXCEPTION_KINDS, groupPageInput, type InboxExceptionKind, type InboxQuery, ruleSchema } from "../schemas";

/**
 * The exceptions inbox (04-screens §6, US-21): open exceptions of one period
 * in cause groups, each group's first rows, and what the screen needs around
 * them (filters, matching still running, the inbox-zero summary). Advisors
 * see their own book and what is assigned to them — RLS decides, the query
 * does not filter by role.
 */

/** Rows rendered per group before "show all" (03 §10). */
export const GROUP_PREVIEW = 9;
/** Rows per "show more" page. */
export const GROUP_PAGE = 200;

export interface InboxRowDto {
  id: string;
  version: number;
  kind: InboxExceptionKind;
  groupKey: string;
  clientName: string | null;
  policyNumber: string | null;
  productLine: ProductLine | null;
  insurerId: string;
  insurerCode: string;
  advisorInitials: string | null;
  /** Missing payments: expected; mismatches and clawbacks: the difference; otherwise what the line paid. */
  amountMinor: number | null;
  createdAt: string;
  assigneeName: string | null;
  /** Managers, and the assignee of the row. */
  canDecide: boolean;
}

export interface GroupRuleDto {
  insurerId: string;
  rules: NormalizationRule[];
}

export interface GroupDto {
  groupKey: string;
  kind: InboxExceptionKind;
  /** The insurer when the whole group belongs to one (rule groups). */
  insurerCode: string | null;
  insurerName: string | null;
  count: number;
  /** Missing: what is missing (negative); mismatches and clawbacks: the sum of differences. */
  moneyMinor: number | null;
  rule: GroupRuleDto | null;
  rows: InboxRowDto[];
  /** Cursor for the next page, or null when `rows` is the whole group. */
  nextAfter: string | null;
}

export interface FilterOption {
  id: string;
  label: string;
}

export interface InboxDto {
  period: string;
  periods: string[];
  periodClosed: boolean;
  /** The month is over (Prague time): only then can it be closed (04 §6, M9 review M16). */
  periodEnded: boolean;
  isManager: boolean;
  openCount: number;
  missingMinor: number;
  snoozedCount: number;
  groups: GroupDto[];
  /** Insurers whose statements of the period are still being matched. */
  matchingInsurers: string[];
  hasImports: boolean;
  /** Uploaded statements of the period without an import yet (managers; 0 for advisors). */
  waitingFiles: number;
  totalLines: number;
  resolved: Partial<Record<ExceptionResolution, number>>;
  rulesCreated: number;
  /** Insurers with a claim list this period (exceptions resolved as "claim raised"), for the CSV export. */
  claims: { insurerId: string; insurerCode: string; count: number }[];
  filters: { insurers: FilterOption[]; advisors: FilterOption[]; assignees: FilterOption[] };
}

const ROW_SELECT = {
  id: true,
  version: true,
  kind: true,
  groupKey: true,
  insurerId: true,
  expectedAmountMinor: true,
  actualAmountMinor: true,
  amountDeltaMinor: true,
  createdAt: true,
  assigneeId: true,
  insurer: { select: { shortCode: true } },
  advisor: { select: { displayName: true } },
  assignee: { select: { displayName: true } },
  line: { select: { policyNumberRaw: true, clientNameRaw: true } },
  policy: { select: { policyNumber: true, productLine: true, client: { select: { displayName: true } } } },
} as const satisfies Prisma.ExceptionSelect;

type RowRecord = Prisma.ExceptionGetPayload<{ select: typeof ROW_SELECT }>;

function isManager(member: MemberContext): boolean {
  return member.role === "owner" || member.role === "manager";
}

function initials(name: string | null | undefined): string | null {
  if (name === null || name === undefined) {
    return null;
  }
  const letters = name
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase());
  return letters.slice(0, 2).join("") || null;
}

/** Kinds whose policy is a suggestion, not the line's matched policy. */
const CANDIDATE_KINDS: ReadonlySet<InboxExceptionKind> = new Set(["unknown_policy", "suggested_match"]);

function rowAmount(row: Pick<RowRecord, "kind" | "expectedAmountMinor" | "actualAmountMinor" | "amountDeltaMinor">): number | null {
  const value =
    row.kind === "missing_payment" ? row.expectedAmountMinor : row.kind === "amount_mismatch" || row.kind === "unexpected_clawback" ? row.amountDeltaMinor : row.actualAmountMinor;
  return value === null ? null : Number(value);
}

export function toRow(row: RowRecord, member: MemberContext): InboxRowDto {
  return {
    id: row.id,
    version: row.version,
    kind: row.kind,
    groupKey: row.groupKey,
    // The book's name wherever the policy is the line's own (M9 review m17); for an unknown number the
    // policy is only a candidate, so the row keeps the name as the insurer printed it.
    clientName: (CANDIDATE_KINDS.has(row.kind) ? (row.line?.clientNameRaw ?? row.policy?.client.displayName) : (row.policy?.client.displayName ?? row.line?.clientNameRaw)) ?? null,
    policyNumber: row.line?.policyNumberRaw ?? row.policy?.policyNumber ?? null,
    productLine: row.policy?.productLine ?? null,
    insurerId: row.insurerId,
    insurerCode: row.insurer.shortCode,
    advisorInitials: initials(row.advisor?.displayName),
    amountMinor: rowAmount(row),
    createdAt: row.createdAt.toISOString(),
    assigneeName: row.assignee?.displayName ?? null,
    canDecide: isManager(member) || row.assigneeId === member.userId,
  };
}

function monthDate(month: string): Date {
  return new Date(`${month}-01T00:00:00Z`);
}

/** The search as typed and folded (`app.fold_czech`); names compare folded, numbers as typed. */
export interface InboxSearch {
  q: string;
  folded: string;
}

export async function inboxSearch(tx: Tx, q: string | undefined): Promise<InboxSearch | null> {
  return q === undefined ? null : { q, folded: await foldCzech(tx, q) };
}

/** The filters of the query as a `where` on open, awake exceptions of the period. */
export function inboxWhere(member: MemberContext, period: string, query: InboxQuery, search: InboxSearch | null): Prisma.ExceptionWhereInput {
  // "Today" is the day in Prague, as on the overview (QA-15).
  const today = dateOf(todayInPrague());
  const assignee = query.assignee === "me" ? member.userId : query.assignee === "none" ? null : query.assignee;
  return {
    orgId: member.orgId,
    period: monthDate(period),
    status: "open",
    ...(query.snoozed === "1" ? { snoozedUntil: { gt: today } } : { OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: today } }] }),
    ...(query.insurer === undefined ? {} : { insurerId: query.insurer }),
    ...(query.kind === undefined ? {} : { kind: query.kind }),
    ...(query.advisor === undefined ? {} : { advisorId: query.advisor }),
    ...(query.assignee === undefined ? {} : { assigneeId: assignee }),
    ...(search === null
      ? {}
      : {
          AND: [
            {
              OR: [
                { line: { policyNumberRaw: { contains: likeLiteral(search.q), mode: "insensitive" } } },
                { line: { clientNameSearch: { contains: likeLiteral(search.folded), mode: "insensitive" } } },
                { policy: { policyNumber: { contains: likeLiteral(search.q), mode: "insensitive" } } },
                { policy: { client: { nameSearch: { contains: likeLiteral(search.folded), mode: "insensitive" } } } },
              ],
            },
          ],
        }),
  };
}

/** Rule groups first (one decision clears them), then the inbox order of kinds. */
function groupRank(groupKey: string, kind: InboxExceptionKind): number {
  if (groupKey.startsWith("unknown_policy:rule:")) {
    return -1;
  }
  return EXCEPTION_KINDS.indexOf(kind);
}

async function groupRule(tx: Tx, orgId: string, groupKey: string): Promise<GroupRuleDto | null> {
  if (!groupKey.startsWith("unknown_policy:rule:")) {
    return null;
  }
  const sample = await tx.exception.findFirst({ where: { orgId, groupKey, status: "open" }, select: { insurerId: true, detail: true } });
  const detail = sample?.detail;
  const rules = typeof detail === "object" && detail !== null && "suggestedRules" in detail ? ruleSchema.array().min(1).max(2).safeParse(detail.suggestedRules) : null;
  return sample === null || rules === null || !rules.success ? null : { insurerId: sample.insurerId, rules: rules.data };
}

/** The rows of one group after `after` (the id of the last row shown). */
export async function groupRows(tx: Tx, member: MemberContext, where: Prisma.ExceptionWhereInput, groupKey: string, take: number, after?: string): Promise<{ rows: InboxRowDto[]; nextAfter: string | null }> {
  const records = await tx.exception.findMany({
    where: { ...where, groupKey, ...(after === undefined ? {} : { id: { gt: after } }) },
    orderBy: { id: "asc" },
    take: take + 1,
    select: ROW_SELECT,
  });
  const page = records.slice(0, take);
  return { rows: page.map((record) => toRow(record, member)), nextAfter: records.length > take ? (page.at(-1)?.id ?? null) : null };
}

/**
 * The period the inbox opens on (M9 review M16): the oldest open period
 * that has statements or exceptions — the one with work — else the newest
 * open period; without periods, the latest month with exceptions.
 */
async function defaultPeriod(tx: Tx, orgId: string): Promise<string | null> {
  // RLS hides imports from advisors: for them the work is their own exceptions.
  const [withWork] = await tx.$queryRaw<{ month: Date }[]>`
    SELECT p.month FROM public.periods p
    WHERE p.org_id = ${orgId}::uuid AND p.status <> 'closed'
      AND (EXISTS (SELECT 1 FROM public.statement_imports i WHERE i.org_id = p.org_id AND i.period = p.month AND i.status NOT IN ('discarded', 'failed'))
           OR EXISTS (SELECT 1 FROM public.exceptions x WHERE x.org_id = p.org_id AND x.period = p.month)
           -- Uploaded statements waiting for their import are work too (M9 re-check R7).
           OR EXISTS (SELECT 1 FROM public.statement_files f WHERE f.org_id = p.org_id AND f.period = p.month AND f.status = 'stored'
                        AND NOT EXISTS (SELECT 1 FROM public.statement_imports w WHERE w.file_id = f.id AND w.status <> 'discarded')))
    ORDER BY p.month LIMIT 1`;
  const open = withWork ?? (await tx.period.findFirst({ where: { orgId, status: { not: "closed" } }, orderBy: { month: "desc" }, select: { month: true } }));
  return open === null ? latestPeriod(tx, orgId) : open.month.toISOString().slice(0, 7);
}

async function latestPeriod(tx: Tx, orgId: string): Promise<string | null> {
  const open = await tx.exception.findFirst({ where: { orgId, status: "open" }, orderBy: { period: "desc" }, select: { period: true } });
  if (open !== null) {
    return open.period.toISOString().slice(0, 7);
  }
  const imported = await tx.exception.findFirst({ where: { orgId }, orderBy: { period: "desc" }, select: { period: true } });
  return imported === null ? null : imported.period.toISOString().slice(0, 7);
}

export async function getInbox(db: Db, member: MemberContext, query: InboxQuery): Promise<Result<InboxDto>> {
  return withUserTx(db, member, async (tx): Promise<Result<InboxDto>> => {
    const currentMonth = todayInPrague().slice(0, 7);
    const period = query.period ?? (await defaultPeriod(tx, member.orgId)) ?? currentMonth;
    const search = await inboxSearch(tx, query.q);
    const where = inboxWhere(member, period, query, search);
    const manager = isManager(member);

    const [grouped, periodRow, periodRows, snoozedCount, insurers] = await Promise.all([
      tx.exception.groupBy({
        by: ["groupKey", "kind"],
        where,
        _count: { _all: true },
        _sum: { expectedAmountMinor: true, amountDeltaMinor: true },
      }),
      tx.period.findFirst({ where: { orgId: member.orgId, month: monthDate(period) }, select: { status: true } }),
      tx.exception.groupBy({ by: ["period"], where: { orgId: member.orgId }, orderBy: { period: "desc" }, take: 24 }),
      tx.exception.count({ where: inboxWhere(member, period, { ...query, snoozed: "1" }, search) }),
      tx.insurer.findMany({ where: { orgId: member.orgId, active: true }, select: { id: true, shortCode: true, name: true }, orderBy: { shortCode: "asc" } }),
    ]);

    const ordered = [...grouped].sort((a, b) => groupRank(a.groupKey, a.kind) - groupRank(b.groupKey, b.kind) || a.groupKey.localeCompare(b.groupKey));
    const groups: GroupDto[] = [];
    for (const group of ordered) {
      const { rows, nextAfter } = await groupRows(tx, member, where, group.groupKey, GROUP_PREVIEW);
      const rule = await groupRule(tx, member.orgId, group.groupKey);
      const insurer = rule === null ? null : (insurers.find((item) => item.id === rule.insurerId) ?? null);
      const money =
        group.kind === "missing_payment"
          ? -Number(group._sum.expectedAmountMinor ?? 0n)
          : group.kind === "amount_mismatch" || group.kind === "unexpected_clawback"
            ? Number(group._sum.amountDeltaMinor ?? 0n)
            : null;
      groups.push({
        groupKey: group.groupKey,
        kind: group.kind,
        insurerCode: insurer?.shortCode ?? null,
        insurerName: insurer?.name ?? null,
        count: group._count._all,
        moneyMinor: money,
        rule,
        rows,
        nextAfter,
      });
    }

    // Matching state and the inbox-zero summary are managers' facts (imports and lines are theirs to read).
    const [matching, imported, waitingFiles, lineCount, resolved, rulesCreated, advisors, members, claims] = manager
      ? await Promise.all([
          tx.statementImport.findMany({
            where: { orgId: member.orgId, period: monthDate(period), status: { in: ["received", "matching"] } },
            select: { insurer: { select: { name: true } } },
          }),
          tx.statementImport.count({ where: { orgId: member.orgId, status: { notIn: ["discarded", "failed"] } } }),
          tx.statementFile.count({ where: { orgId: member.orgId, period: monthDate(period), status: "stored", imports: { none: { status: { not: "discarded" } } } } }),
          tx.statementLine.count({ where: { orgId: member.orgId, period: monthDate(period) } }),
          tx.exception.groupBy({ by: ["resolution"], where: { orgId: member.orgId, period: monthDate(period), status: "resolved" }, _count: { _all: true } }),
          tx.normalizationRule.count({ where: { orgId: member.orgId, createdFromGroupKey: { not: null }, createdAt: { gte: monthDate(period) } } }),
          tx.advisor.findMany({ where: { orgId: member.orgId, active: true }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" } }),
          tx.membership.findMany({ where: { orgId: member.orgId }, select: { userId: true, profile: { select: { displayName: true } } } }),
          tx.exception.groupBy({
            by: ["insurerId"],
            where: { orgId: member.orgId, period: monthDate(period), status: "resolved", resolution: "claim_raised" },
            _count: { _all: true },
          }),
        ])
      : [[], 0, 0, 0, [], 0, [], [], []];

    const openCount = groups.reduce((sum, group) => sum + group.count, 0);
    return ok({
      period,
      periods: [...new Set([period, ...periodRows.map((row) => row.period.toISOString().slice(0, 7))])].sort().reverse(),
      periodClosed: periodRow?.status === "closed",
      periodEnded: period < currentMonth,
      isManager: manager,
      openCount,
      missingMinor: -groups.filter((group) => group.kind === "missing_payment").reduce((sum, group) => sum + (group.moneyMinor ?? 0), 0),
      snoozedCount,
      groups,
      matchingInsurers: [...new Set(matching.map((item) => item.insurer.name))],
      hasImports: !manager || imported > 0,
      waitingFiles,
      totalLines: lineCount,
      resolved: Object.fromEntries(resolved.flatMap((row) => (row.resolution === null ? [] : [[row.resolution, row._count._all]]))),
      rulesCreated,
      claims: claims.flatMap((claim) => {
        const insurer = insurers.find((item) => item.id === claim.insurerId);
        return insurer === undefined ? [] : [{ insurerId: claim.insurerId, insurerCode: insurer.shortCode, count: claim._count._all }];
      }),
      filters: {
        insurers: insurers.map((item) => ({ id: item.id, label: item.shortCode })),
        advisors: advisors.map((item) => ({ id: item.id, label: item.displayName })),
        assignees: members.map((item) => ({ id: item.userId, label: item.profile.displayName })),
      },
    });
  });
}

/** "Show all": the next page of one group. */
export async function getGroupPage(db: Db, member: MemberContext, input: unknown): Promise<Result<{ rows: InboxRowDto[]; nextAfter: string | null }>> {
  const parsed = groupPageInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { groupKey, after, ...query } = parsed.data;
  return withUserTx(db, member, async (tx) => ok(await groupRows(tx, member, inboxWhere(member, query.period, query, await inboxSearch(tx, query.q)), groupKey, GROUP_PAGE, after)));
}
