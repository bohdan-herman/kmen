import "server-only";

import { loadNoticeRules, sendByMarginDays } from "@/features/legal/server/notice-rules";
import { recordAudit } from "@/server/audit";
import type { Db } from "@/server/db/create";
import { JOB_TX_LIMITS, withUserTx } from "@/server/db/tx";
import { type OwnedOrg, orgsNeedingRollover, ownerContext } from "@/server/jobs/maintenance";
import { forEachOrg, type ScheduledTask } from "@/server/jobs/scheduled";
import { dateOf, dayOf, type IsoDay, todayInPrague } from "@/shared/calendar-day";

import { policyCitation } from "./notice";

/**
 * Daily policy roll-over (ADR 0011, roadmap M7.2): an active policy that
 * renews itself (indefinite, or fixed with automatic renewal) and whose
 * insurance period ended moves to the next period, and its notice deadline
 * and send-by are recomputed from the rule in force on the new period's end
 * (ADR 0013). Runs per organisation as its owner, under RLS; the version
 * bump makes an edit prepared on the old period a version conflict.
 */

/** Policies rolled per organisation and run; the rest wait for the next day. */
const BATCH = 5_000;

function shiftDays(day: IsoDay, days: number): IsoDay {
  const date = dateOf(day);
  date.setUTCDate(date.getUTCDate() + days);
  return dayOf(date);
}

/**
 * The insurance period after one ending on `end`: a year from the next day.
 * A period starting on 29 February ends on 28 February next year (the
 * anniversary rolls over to 1 March).
 */
export function nextInsurancePeriod(end: IsoDay): { start: IsoDay; end: IsoDay } {
  const start = shiftDays(end, 1);
  const anniversary = dateOf(start);
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1);
  return { start, end: shiftDays(dayOf(anniversary), -1) };
}

/** The first period after `end` that has not ended before `today` (several when the job missed days). */
export function rolledPeriod(end: IsoDay, today: IsoDay): { start: IsoDay; end: IsoDay } {
  let period = nextInsurancePeriod(end);
  while (period.end < today) {
    period = nextInsurancePeriod(period.end);
  }
  return period;
}

export async function rollOverOrganization(db: Db, org: OwnedOrg, today: IsoDay): Promise<number> {
  const ctx = ownerContext(org, "rollover");
  return withUserTx(
    db,
    ctx,
    async (tx) => {
      const [rules, margin, due] = await Promise.all([
        loadNoticeRules(tx),
        sendByMarginDays(tx, org.org_id),
        tx.policy.findMany({
          where: { orgId: org.org_id, status: "active", termKind: { not: "fixed" }, endDate: null, currentPeriodEnd: { lt: dateOf(today) } },
          select: { id: true, termKind: true, currentPeriodEnd: true },
          orderBy: { currentPeriodEnd: "asc" },
          take: BATCH,
        }),
      ]);
      // Policies sharing a period end and term get the same new dates: one update per group.
      const groups = new Map<string, { termKind: "indefinite" | "fixed_auto_renew"; end: IsoDay; ids: string[] }>();
      for (const policy of due) {
        if (policy.termKind === "fixed") {
          continue;
        }
        const end = dayOf(policy.currentPeriodEnd);
        const key = `${policy.termKind}|${end}`;
        const group = groups.get(key) ?? { termKind: policy.termKind, end, ids: [] };
        group.ids.push(policy.id);
        groups.set(key, group);
      }
      let rolled = 0;
      for (const group of groups.values()) {
        const period = rolledPeriod(group.end, today);
        const citation = policyCitation(rules, { termKind: group.termKind, status: "active", currentPeriodEnd: period.end }, margin);
        const { count } = await tx.policy.updateMany({
          where: { orgId: org.org_id, id: { in: group.ids }, currentPeriodEnd: dateOf(group.end) },
          data: {
            currentPeriodStart: dateOf(period.start),
            currentPeriodEnd: dateOf(period.end),
            noticeDeadline: citation === null ? null : dateOf(citation.noticeDeadline),
            sendByDate: citation === null ? null : dateOf(citation.sendByDate),
            version: { increment: 1 },
          },
        });
        rolled += count;
      }
      if (rolled > 0) {
        await recordAudit(tx, { userId: ctx.userId, orgId: org.org_id, requestId: ctx.requestId }, { action: "policy.rollover", subjectType: "organization", subjectId: org.org_id, detail: { policies: rolled } });
      }
      return rolled;
    },
    JOB_TX_LIMITS,
  );
}

export const rolloverTask: ScheduledTask = {
  name: "rollover",
  async run({ db, now }) {
    const today = todayInPrague(now);
    return forEachOrg("rollover", await orgsNeedingRollover(db, today), (org) => rollOverOrganization(db, org, today));
  },
};
