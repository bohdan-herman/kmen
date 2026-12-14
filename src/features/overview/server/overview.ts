import "server-only";

import { type SeedProgressDto, seedProgress } from "@/features/demo/server/sandbox";
import { groupDeadlines } from "@/features/deadlines/grouping";
import { type DeadlineItemDto, listDeadlines } from "@/features/deadlines/server/deadlines";
import { advisorTotals, minor } from "@/features/ledger/server/totals";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { PeriodStatus } from "@/server/db/generated/enums";
import { withUserTx } from "@/server/db/tx";
import { errorFields, log } from "@/server/log";
import { todayInPrague } from "@/shared/calendar-day";
import { type IsoMonth, monthOf } from "@/shared/period";

import { type NextStep, nextStep } from "../next-step";

/**
 * The overview (US-01, US-40, 04-screens §2): what needs the user this week.
 * Each block loads on its own and a failed one is `null` — the page shows
 * the others and a retry for that one (the designed partial state). RLS
 * scopes every figure: an advisor's counts are their own.
 */

/** Rows in the overview's deadline list. */
const DEADLINE_ROWS = 5;

export interface OverviewPeriodDto {
  id: string;
  month: IsoMonth;
  status: PeriodStatus;
  /** Insurers whose statement for the month is in the library, imported or not. */
  statementsReceived: number;
  statementsImported: number;
  statementsExpected: number;
  lineCount: number;
  matchedCount: number;
  openExceptions: number;
  /** Open, awake missing payments — the inbox's *chybí* (04 §2, M9 review M15); null until the period has lines. */
  missingCommissionMinor: number | null;
  /** What open amount mismatches paid short, shown as a muted line under the figure; null until the period has lines. */
  shortPaidMinor: number | null;
}

export interface ManagerFiguresDto {
  insurers: number;
  /** Stored statement files with no import yet, and the oldest month they belong to. */
  waitingFiles: number;
  waitingMonth: IsoMonth | null;
  openExceptions: number;
  /** The oldest period that is not closed: the one that closes next. */
  period: OverviewPeriodDto | null;
}

export interface OverviewDeadlinesDto {
  today: string;
  /** Open items due from today to Sunday, in date order, at most five. */
  rows: DeadlineItemDto[];
  /** Open items due from today to Sunday. */
  count: number;
  byKind: Partial<Record<DeadlineItemDto["kind"], number>>;
  /** Open items past their due date: a second line under the figure, never in the rows (04 §2, M9 review M4). */
  overdue: number;
  /** The first open item after this week, when nothing is due this week. */
  nearest: DeadlineItemDto | null;
  /** The advisor's *Nejbližší termín*: the earliest upcoming item they can act on, a renewal before anything else. */
  next: DeadlineItemDto | null;
}

export interface ManagerOverviewDto {
  view: "manager";
  /** The demo's seed job while it runs (or failed); null otherwise, and when it could not be read. */
  seed: SeedProgressDto | null;
  figures: ManagerFiguresDto | null;
  deadlines: OverviewDeadlinesDto | null;
  next: NextStep | null;
}

export interface AdvisorPayoutDto {
  /** The advisor's share so far in the oldest open period; null when every period is closed. */
  estimate: { month: IsoMonth; amountMinor: number } | null;
}

export interface AdvisorOverviewDto {
  view: "advisor";
  payout: AdvisorPayoutDto | null;
  openExceptions: number | null;
  deadlines: OverviewDeadlinesDto | null;
}

/** Runs one block; a failure is logged with ids only and becomes `null`. */
async function block<T>(member: MemberContext, name: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    log.error(`overview.${name}_failed`, { orgId: member.orgId, requestId: member.requestId, ...errorFields(error) });
    return null;
  }
}

interface FiguresRow {
  insurers: number;
  waiting_files: number;
  waiting_month: Date | null;
  open_exceptions: number;
  period_id: string | null;
  period_month: Date | null;
  period_status: PeriodStatus | null;
  statements_received: number;
  statements_imported: number;
  line_count: number;
  matched_count: number;
  period_open_exceptions: number;
  missing_minor: bigint;
  short_minor: bigint;
}

export async function managerFigures(db: Db, member: MemberContext, today = todayInPrague()): Promise<ManagerFiguresDto> {
  const [row] = await withUserTx(
    db,
    member,
    (tx) => tx.$queryRaw<FiguresRow[]>`
      WITH next_period AS (
        SELECT p.id, p.month, p.status FROM public.periods p
        WHERE p.org_id = ${member.orgId}::uuid AND p.status <> 'closed'
        ORDER BY p.month LIMIT 1
      ),
      waiting AS (
        SELECT f.period FROM public.statement_files f
        WHERE f.org_id = ${member.orgId}::uuid AND f.status = 'stored'
          AND NOT EXISTS (SELECT 1 FROM public.statement_imports i WHERE i.org_id = f.org_id AND i.file_id = f.id AND i.status <> 'discarded')
      )
      SELECT (SELECT count(*) FROM public.insurers n WHERE n.org_id = ${member.orgId}::uuid AND n.active)::int AS insurers,
             (SELECT count(*) FROM waiting)::int AS waiting_files,
             (SELECT min(w.period) FROM waiting w) AS waiting_month,
             (SELECT count(*) FROM public.exceptions x WHERE x.org_id = ${member.orgId}::uuid AND x.status = 'open')::int AS open_exceptions,
             np.id AS period_id, np.month AS period_month, np.status AS period_status,
             coalesce((SELECT count(DISTINCT f.insurer_id) FROM public.statement_files f
                        WHERE f.org_id = ${member.orgId}::uuid AND f.period = np.month AND f.status = 'stored'), 0)::int AS statements_received,
             coalesce((SELECT count(DISTINCT i.insurer_id) FROM public.statement_imports i
                        WHERE i.org_id = ${member.orgId}::uuid AND i.period = np.month AND i.status = 'ready'), 0)::int AS statements_imported,
             coalesce(l.line_count, 0)::int AS line_count,
             coalesce(l.matched_count, 0)::int AS matched_count,
             coalesce(e.open_count, 0)::int AS period_open_exceptions,
             coalesce(e.missing, 0)::bigint AS missing_minor,
             coalesce(e.short, 0)::bigint AS short_minor
      FROM (SELECT 1) one
      LEFT JOIN next_period np ON true
      LEFT JOIN LATERAL (
        SELECT count(*) AS line_count, count(*) FILTER (WHERE x.match_status = 'matched') AS matched_count
        FROM public.statement_lines x WHERE x.org_id = ${member.orgId}::uuid AND x.period = np.month
      ) l ON true
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE x.status = 'open') AS open_count,
               sum(coalesce(x.expected_amount_minor, 0)) FILTER (WHERE x.kind = 'missing_payment' AND x.awake) AS missing,
               sum(greatest(-coalesce(x.amount_delta_minor, 0), 0)) FILTER (WHERE x.kind = 'amount_mismatch' AND x.awake) AS short
        FROM (
          -- Open and not snoozed: the rows the inbox shows by default (inboxWhere).
          SELECT x.*, x.status = 'open' AND (x.snoozed_until IS NULL OR x.snoozed_until <= ${today}::date) AS awake
          FROM public.exceptions x WHERE x.org_id = ${member.orgId}::uuid AND x.period = np.month
        ) x
      ) e ON true`,
  );
  if (row === undefined) {
    throw new Error("overview figures returned no row");
  }
  const period: OverviewPeriodDto | null =
    row.period_id === null || row.period_month === null || row.period_status === null
      ? null
      : {
          id: row.period_id,
          month: monthOf(row.period_month),
          status: row.period_status,
          statementsReceived: row.statements_received,
          statementsImported: row.statements_imported,
          statementsExpected: row.insurers,
          lineCount: row.line_count,
          matchedCount: row.matched_count,
          openExceptions: row.period_open_exceptions,
          missingCommissionMinor: row.line_count === 0 ? null : minor(row.missing_minor),
          shortPaidMinor: row.line_count === 0 ? null : minor(row.short_minor),
        };
  return {
    insurers: row.insurers,
    waitingFiles: row.waiting_files,
    waitingMonth: row.waiting_month === null ? null : monthOf(row.waiting_month),
    openExceptions: row.open_exceptions,
    period,
  };
}

/**
 * This week's part of the deadlines screen (04-screens §2 as changed in the
 * M9 review, M4): the figure and the rows are what is due from today to
 * Sunday; overdue items are only counted, so a backlog never pushes this
 * week's work out of sight.
 */
export function summariseDeadlines(items: readonly DeadlineItemDto[], today: string): OverviewDeadlinesDto {
  const sections = groupDeadlines(items, today);
  const due = sections.thisWeek.flatMap((day) => day.items);
  const byKind: OverviewDeadlinesDto["byKind"] = {};
  for (const item of due) {
    byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
  }
  const upcoming = [...due, ...sections.nextWeek, ...sections.later].filter((item) => item.canAct);
  const next = upcoming.find((item) => item.kind === "renewal_notice") ?? upcoming[0] ?? null;
  return { today, rows: due.slice(0, DEADLINE_ROWS), count: due.length, byKind, overdue: sections.overdue.length, nearest: due.length === 0 ? sections.nearest : null, next };
}

async function deadlines(db: Db, member: MemberContext, today: string): Promise<OverviewDeadlinesDto> {
  const data = await listDeadlines(db, member, { mine: member.role === "advisor" }, today);
  return summariseDeadlines(data.items, today);
}

export async function managerOverview(db: Db, member: MemberContext, today = todayInPrague()): Promise<ManagerOverviewDto> {
  const [seed, figures, due] = await Promise.all([
    block(member, "seed", () => seedProgress(db, member)),
    block(member, "figures", () => managerFigures(db, member, today)),
    block(member, "deadlines", () => deadlines(db, member, today)),
  ]);
  return { view: "manager", seed, figures, deadlines: due, next: figures === null ? null : nextStep(figures) };
}

async function advisorPayout(db: Db, member: MemberContext): Promise<AdvisorPayoutDto> {
  const advisorId = member.advisorId;
  if (advisorId === null) {
    return { estimate: null };
  }
  return withUserTx(db, member, async (tx) => {
    const period = await tx.period.findFirst({
      where: { orgId: member.orgId, status: { not: "closed" } },
      orderBy: { month: "asc" },
      select: { id: true, month: true },
    });
    if (period === null) {
      return { estimate: null };
    }
    const [own] = await advisorTotals(tx, member.orgId, period.id, advisorId);
    return { estimate: { month: monthOf(period.month), amountMinor: own === undefined ? 0 : minor(own.advisor_share_minor) } };
  });
}

export async function advisorOverview(db: Db, member: MemberContext, today = todayInPrague()): Promise<AdvisorOverviewDto> {
  const [payout, openExceptions, due] = await Promise.all([
    block(member, "payout", () => advisorPayout(db, member)),
    // RLS shows an advisor their own exceptions and those assigned to them.
    block(member, "exceptions", () => withUserTx(db, member, (tx) => tx.exception.count({ where: { orgId: member.orgId, status: "open" } }))),
    block(member, "deadlines", () => deadlines(db, member, today)),
  ]);
  return { view: "advisor", payout, openExceptions, deadlines: due };
}
