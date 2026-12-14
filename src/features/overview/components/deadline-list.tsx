import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import type { DeadlineItemDto } from "@/features/deadlines/server/deadlines";
import { dateOf } from "@/shared/calendar-day";
import { formatDate, formatMonth, type UiLocale } from "@/shared/format";
import { buttonClasses } from "@/shared/ui/styles";

import type { OverviewDeadlinesDto } from "../server/overview";

type DeadlineTranslator = Awaited<ReturnType<typeof getTranslations<"Deadlines">>>;

/** The deadline's one-line sentence, as the deadlines screen words it (04-screens §10). */
export function deadlineSentence(item: DeadlineItemDto, today: string, t: DeadlineTranslator, locale: UiLocale): string {
  const month = item.month === null ? "" : formatMonth(item.month, locale);
  switch (item.kind) {
    case "renewal_notice":
      return t("sentences.renewal", { client: item.clientName ?? "" });
    case "statement_overdue":
      return t(item.dueOn < today ? "sentences.statementLate" : "sentences.statementDue", { insurer: item.insurerName ?? "", month, date: formatDate(dateOf(item.dueOn), locale) });
    case "clawback_expected":
      return t("sentences.clawback", { client: item.clientName ?? "" });
    case "payout_due":
      return t("sentences.payout", { month });
  }
}

/** "Tento týden" (04-screens §2): overdue and this week's open deadlines, five at most. */
export async function DeadlineList({ orgId, deadlines }: { orgId: string; deadlines: OverviewDeadlinesDto | null }) {
  const [t, td, locale] = await Promise.all([getTranslations("Overview"), getTranslations("Deadlines"), getLocale()]);
  const weekday = new Intl.DateTimeFormat(locale === "cs" ? "cs-CZ" : "en-GB", { weekday: "short", timeZone: "UTC" });
  return (
    <section aria-labelledby="overview-week" className="flex flex-col items-start gap-3">
      <h2 id="overview-week" className="text-md font-semibold">
        {t("thisWeek")}
      </h2>
      {deadlines === null ? (
        <p className="text-sm text-fg-muted">
          {t("deadlinesFailed")}{" "}
          <Link href={`/app/${orgId}`} className={buttonClasses("link")}>
            {t("figures.retry")}
          </Link>
        </p>
      ) : deadlines.rows.length === 0 ? (
        <p className="text-sm text-fg-muted">
          {t("noDeadlines")}
          {deadlines.nearest === null
            ? null
            : ` ${t("nearest", { date: formatDate(dateOf(deadlines.nearest.dueOn), locale), kind: t(`kindNames.${deadlines.nearest.kind}`) })}`}
        </p>
      ) : (
        <ul className="flex w-full flex-col divide-y divide-line">
          {deadlines.rows.map((item) => (
            <li key={item.key} className="flex flex-col gap-0.5 py-2 md:flex-row md:items-baseline md:gap-4">
              <span className={`shrink-0 text-sm tabular-nums ${item.dueOn < deadlines.today ? "text-danger-text" : "text-fg-muted"}`}>
                {weekday.format(dateOf(item.dueOn))} {formatDate(dateOf(item.dueOn), locale)}
              </span>
              <span className="min-w-0 flex-1 text-base text-fg">{deadlineSentence(item, deadlines.today, td, locale)}</span>
              {item.advisorName === null ? null : <span className="shrink-0 text-sm text-fg-muted">{item.advisorName}</span>}
            </li>
          ))}
        </ul>
      )}
      <Link href={`/app/${orgId}/deadlines`} className={buttonClasses("link")}>
        {t("allDeadlines")}
      </Link>
    </section>
  );
}
