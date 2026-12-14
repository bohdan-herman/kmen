import { ChevronRight, Wallet } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { formatCount, formatDate, formatMoneyMinor, formatMonth } from "@/shared/format";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import type { PeriodRowDto } from "../server/periods";
import { capitalise, formatShare } from "./ledger-format";

/**
 * The periods list (04-screens §9.1): a table from 768 px, cards on phones.
 * The only primary action closes the oldest open period; first run explains
 * that a period starts with its first statement.
 */
export async function PeriodsList({ orgId, periods }: { orgId: string; periods: PeriodRowDto[] }) {
  const [t, locale] = await Promise.all([getTranslations("Ledger"), getLocale()]);
  const href = (period: PeriodRowDto) => `/app/${orgId}/periods/${period.id}`;
  // An empty month has no money yet: a dash, like its other columns (M9 review n6).
  const money = (value: number | null, period: PeriodRowDto) => (value === null || period.lineCount === 0 ? "—" : formatMoneyMinor(value, locale));
  const oldestOpen = periods.filter((period) => period.status === "open").at(-1);

  if (periods.every((period) => period.lineCount === 0)) {
    return (
      <div className="flex max-w-prose flex-col items-start gap-2 py-6">
        <Wallet size={20} {...ICON} className="text-fg-subtle" />
        <h2 className="text-md font-semibold">{t("periods.firstRun.title")}</h2>
        <p className="text-sm text-fg-muted">{t("periods.firstRun.body")}</p>
        <Link href={`/app/${orgId}/statements/import`} className={buttonClasses("primary")}>
          {t("periods.firstRun.action")}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {oldestOpen === undefined || oldestOpen.lineCount === 0 ? null : (
        <div>
          <Link href={`${href(oldestOpen)}?close=1`} className={buttonClasses("primary")}>
            {t("periods.closeOldest", { month: formatMonth(oldestOpen.month, locale) })}
          </Link>
        </div>
      )}

      <div className="hidden overflow-x-auto rounded-lg border border-line md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("periods.caption")}</caption>
          <thead className="bg-sunken text-left text-fg-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{t("periods.columns.period")}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("periods.columns.status")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("periods.columns.statements")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("periods.columns.matched")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("periods.columns.openExceptions")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("periods.columns.commission")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("periods.columns.payouts")}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("periods.columns.closedBy")}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("periods.columns.closedAt")}</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((period) => (
              <tr key={period.id} data-testid="period-row" className="border-t border-line hover:bg-hover">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link href={href(period)} className="text-fg underline-offset-2 hover:underline">
                    {capitalise(formatMonth(period.month, locale))}
                  </Link>
                </th>
                <td className="px-3 py-2">{t(`status.${period.status}`)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{`${period.statementsReceived}/${period.statementsExpected}`}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatShare(period.matchedCount, period.lineCount, locale) ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatCount(period.openExceptions, locale)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(period.commissionMinor, period)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(period.payoutsMinor, period)}</td>
                <td className="px-3 py-2">{period.closedByName ?? "—"}</td>
                <td className="px-3 py-2 tabular-nums">{period.closedAt === null ? "—" : formatDate(new Date(period.closedAt), locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-2 md:hidden" aria-label={t("periods.caption")}>
        {periods.map((period) => (
          <li key={period.id}>
            <Link href={href(period)} className="flex items-center gap-3 rounded-lg border border-line bg-raised px-4 py-3 hover:bg-hover">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium">{capitalise(formatMonth(period.month, locale))}</span>
                <span className="text-sm text-fg-muted">
                  {t("periods.card", {
                    status: t(`status.${period.status}`),
                    matched: formatShare(period.matchedCount, period.lineCount, locale) ?? "—",
                    open: formatCount(period.openExceptions, locale),
                  })}
                </span>
                <span className="text-sm tabular-nums">{t("periods.cardMoney", { commission: money(period.commissionMinor, period), payouts: money(period.payoutsMinor, period) })}</span>
              </span>
              <ChevronRight size={20} {...ICON} className="shrink-0 text-fg-subtle" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
