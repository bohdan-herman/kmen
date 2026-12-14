import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { daysUntil } from "@/features/deadlines/grouping";
import { dateOf } from "@/shared/calendar-day";
import { formatCount, formatDate, formatMoneyMinor, formatMonth } from "@/shared/format";
import { ICON } from "@/shared/ui/styles";

import type { AdvisorOverviewDto } from "../server/overview";
import { deadlineSentence, DeadlineList } from "./deadline-list";

/** 04 §2 advisor rows: label left, count and chevron right, 56 px (M9 review m8). */
const ROW_LINK = "flex h-(--k-row-inbox) w-full items-center justify-between gap-2 rounded-md px-3 text-base font-medium text-fg hover:bg-hover";

/**
 * The advisor's overview (04-screens §2): the next deadline, this month's
 * payout estimate, their own exceptions and this week's deadlines — never a
 * manager figure (RLS scopes every number to the advisor). Until the first
 * statements arrive there is nothing to show but what will appear here.
 */
export async function AdvisorOverview({ orgId, orgName, data }: { orgId: string; orgName: string; data: AdvisorOverviewDto }) {
  const [t, td, locale] = await Promise.all([getTranslations("Overview"), getTranslations("Deadlines"), getLocale()]);
  const base = `/app/${orgId}`;
  const due = data.deadlines;
  const next = due === null ? null : (due.rows[0] ?? due.nearest);
  const estimate = data.payout?.estimate ?? null;
  const empty = due !== null && next === null && data.openExceptions === 0 && (estimate === null || estimate.amountMinor === 0);
  if (empty) {
    return (
      <section className="flex max-w-prose flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("advisorWelcome")}</h1>
          <p className="text-sm text-fg-muted">{orgName}</p>
        </div>
        <p className="text-md text-fg-muted">{t("advisorBody")}</p>
      </section>
    );
  }
  const relative = (dueOn: string, today: string) => {
    const days = daysUntil(dueOn, today);
    return days < 0 ? td("relative.overdue", { count: -days }) : days === 0 ? td("relative.today") : days === 1 ? td("relative.tomorrow") : td("relative.inDays", { count: days });
  };
  return (
    <div className="flex max-w-form flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <section aria-labelledby="advisor-next" className="flex flex-col gap-1 border-b border-line pb-4">
        <h2 id="advisor-next" className="text-sm text-fg-muted">
          {t("nextDeadline")}
        </h2>
        {due === null ? (
          <p className="text-sm text-fg-muted">{t("deadlinesFailed")}</p>
        ) : next === null ? (
          <p className="text-base text-fg-muted">{t("noUpcoming")}</p>
        ) : (
          <>
            <p className="text-lg font-semibold">{deadlineSentence(next, due.today, td, locale)}</p>
            {next.noticeDeadline === null ? null : <p className="text-base text-fg">{td("mustArrive", { date: formatDate(dateOf(next.noticeDeadline), locale) })}</p>}
            <p className={`text-sm ${next.dueOn < due.today ? "text-danger-text" : "text-fg-muted"}`}>
              {formatDate(dateOf(next.dueOn), locale)} · {relative(next.dueOn, due.today)}
            </p>
          </>
        )}
      </section>
      <section aria-labelledby="advisor-payout" className="flex flex-col gap-1 border-b border-line pb-4">
        <h2 id="advisor-payout" className="text-sm text-fg-muted">
          {estimate === null ? t("periodHeading") : t("payout", { month: formatMonth(estimate.month, locale) })}
        </h2>
        {data.payout === null ? (
          <p className="text-sm text-fg-muted">{t("periodFailed")}</p>
        ) : estimate === null ? (
          <p className="text-base text-fg-muted">{t("noPayout")}</p>
        ) : (
          <p className="text-2xl font-semibold tabular-nums">{t("payoutEstimate", { amount: formatMoneyMinor(estimate.amountMinor, locale) })}</p>
        )}
      </section>
      <ul className="flex flex-col divide-y divide-line border-b border-line">
        <li>
          <Link href={`${base}/exceptions`} className={ROW_LINK}>
            <span>{t("myExceptions")}</span>
            <span className="flex items-center gap-2 tabular-nums">
              {data.openExceptions === null ? "—" : formatCount(data.openExceptions, locale)}
              <ChevronRight size={16} {...ICON} />
            </span>
          </Link>
        </li>
        <li>
          <Link href={`${base}/deadlines?mine=1`} className={ROW_LINK}>
            <span>{t("deadlinesThisWeek")}</span>
            <span className="flex items-center gap-2 tabular-nums">
              {due === null ? "—" : formatCount(due.count, locale)}
              <ChevronRight size={16} {...ICON} />
            </span>
          </Link>
        </li>
      </ul>
      <DeadlineList orgId={orgId} deadlines={due} />
    </div>
  );
}
