import { ChevronRight, Download, Info, Lock } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import type { Result } from "@/server/errors";
import { formatCount, formatDate, formatMoneyMinor, formatMonth } from "@/shared/format";
import { Banner } from "@/shared/ui/banner";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import type { AdjustmentCreatedDto } from "../server/adjustments";
import type { ClosedPeriodDto } from "../server/close";
import type { PeriodDetailDto } from "../server/periods";
import { AdjustmentDialog } from "./adjustment-dialog";
import { ClosePeriod } from "./close-period";
import { capitalise, formatShare, formatSplit, formatTime } from "./ledger-format";

export interface PeriodActions {
  close: (input: unknown) => Promise<Result<ClosedPeriodDto>>;
  createAdjustment: (input: unknown) => Promise<Result<AdjustmentCreatedDto>>;
}

/**
 * A period's detail (04-screens §9.2): figures, the per-advisor preview (or
 * the snapshots once closed), adjustments, and the close flow. A closed
 * period is read-only with its banner and the payout export.
 */
export async function PeriodDetail({ orgId, detail, actions, openClose = false }: { orgId: string; detail: PeriodDetailDto; actions: PeriodActions; openClose?: boolean }) {
  const [t, locale] = await Promise.all([getTranslations("Ledger"), getLocale()]);
  const { period } = detail;
  const month = formatMonth(period.month, locale);
  const money = (value: number) => formatMoneyMinor(value, locale);
  const closed = period.status === "closed";
  const payoutsMinor = detail.advisors.reduce((sum, row) => sum + row.shareMinor, 0);
  const inboxHref = `/app/${orgId}/exceptions?period=${period.month}`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link href={`/app/${orgId}/periods`} className="text-sm text-fg-muted underline-offset-2 hover:underline">
            {t("detail.back")}
          </Link>
          <h1 className="text-xl font-semibold">{t("detail.title", { month: capitalise(month), status: t(`status.${period.status}`) })}</h1>
        </div>
        {closed ? (
          <a href={`/api/exports/payouts/${period.id}?orgId=${orgId}`} className={buttonClasses("secondary")} download>
            <Download size={16} {...ICON} />
            {t("detail.export")}
          </a>
        ) : (
          <ClosePeriod
            orgId={orgId}
            periodId={period.id}
            version={period.version}
            month={period.month}
            advisorCount={detail.advisors.filter((row) => !row.isHouse).length}
            payoutsMinor={payoutsMinor}
            openExceptions={period.openExceptions}
            openExceptionsMinor={period.openExceptionsMinor}
            inboxHref={inboxHref}
            canClose={detail.canClose && detail.matchingInsurers.length === 0}
            initiallyOpen={openClose}
            close={actions.close}
          />
        )}
      </div>

      {closed && period.closedAt !== null ? (
        <Banner tone="neutral" icon={<Lock size={16} {...ICON} />}>
          {t("detail.closedBanner", {
            date: formatDate(new Date(period.closedAt), locale),
            time: formatTime(new Date(period.closedAt), locale),
            name: period.closedByName ?? "—",
          })}
        </Banner>
      ) : null}
      {!closed && detail.earlierOpenMonth !== null ? (
        <Banner tone="info" icon={<Info size={16} {...ICON} />}>
          {t("detail.earlierOpen", { month: formatMonth(detail.earlierOpenMonth, locale) })}
        </Banner>
      ) : null}
      {!closed && detail.matchingInsurers.length > 0 ? (
        <Banner tone="info" icon={<Info size={16} {...ICON} />}>
          {t("detail.matching", { insurers: detail.matchingInsurers.join(", ") })}
        </Banner>
      ) : null}
      {!closed && detail.missingInsurers.length > 0 ? (
        <Banner tone="warning" icon={<Info size={16} {...ICON} />}>
          {t("detail.missing", { insurers: detail.missingInsurers.join(", ") })}
        </Banner>
      ) : null}

      <dl className="flex flex-col gap-1 text-sm">
        <div className="flex flex-wrap gap-x-3">
          <dt className="sr-only">{t("detail.figures")}</dt>
          <dd>
            {t("detail.lines", {
              lines: formatCount(period.lineCount, locale),
              matched: formatShare(period.matchedCount, period.lineCount, locale) ?? "—",
              open: formatCount(period.openExceptions, locale),
              adjustments: formatCount(period.adjustmentCount, locale),
            })}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-3">
          <dt className="sr-only">{t("detail.money")}</dt>
          <dd className="tabular-nums">
            {t("detail.totals", { commission: money(period.commissionMinor), clawbacks: money(period.clawbacksMinor), adjustments: money(period.adjustmentsMinor) })}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="advisor-payouts" className="flex flex-col gap-2">
        <h2 id="advisor-payouts" className="text-md font-semibold">
          {closed ? t("detail.snapshots") : t("detail.preview")}
        </h2>
        {detail.advisors.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("detail.noAdvisors")}</p>
        ) : (
          <>
            {/* Phones: one card per advisor, the payout first (03 §9.5, M9 review B2). */}
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line md:hidden" data-testid="advisor-payout-cards">
              {detail.advisors.map((row) => {
                const name = row.isHouse ? t("detail.house", { name: row.name }) : row.name;
                const body = (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate font-medium">{name}</span>
                        <span className="shrink-0 text-lg font-semibold tabular-nums">{money(row.shareMinor)}</span>
                      </span>
                      <span className="text-sm text-fg-muted tabular-nums">
                        {t("detail.cardBreakdown", { commission: money(row.grossMinor), clawbacks: money(row.clawbacksMinor), adjustments: money(row.adjustmentsMinor) })}
                      </span>
                    </span>
                    {row.isHouse ? null : <ChevronRight size={16} {...ICON} className="shrink-0 text-fg-subtle" />}
                  </>
                );
                return (
                  <li key={row.advisorId}>
                    {row.isHouse ? (
                      <div className="flex items-center gap-2 px-4 py-3">{body}</div>
                    ) : (
                      <Link
                        href={`/app/${orgId}/payouts?advisor=${row.advisorId}&month=${period.month}`}
                        aria-label={`${name}, ${t("columns.payout")} ${money(row.shareMinor)}`}
                        className="flex items-center gap-2 px-4 py-3 hover:bg-hover"
                      >
                        {body}
                      </Link>
                    )}
                  </li>
                );
              })}
              <li className="flex items-baseline justify-between gap-3 px-4 py-3">
                <span className="font-medium">{t("columns.total")}</span>
                <span className="text-lg font-semibold tabular-nums">{money(payoutsMinor)}</span>
              </li>
            </ul>
            <div className="hidden min-w-0 overflow-x-auto rounded-lg border border-line md:block">
              <table className="w-full text-sm" data-testid="advisor-payouts">
                <thead className="bg-sunken text-left text-fg-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">{t("columns.advisor")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("columns.split")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("columns.commission")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("columns.clawbacks")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("columns.adjustments")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("columns.payout")}</th>
                    <th scope="col" className="w-10 px-3 py-2">
                      <span className="sr-only">{t("columns.lines")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {detail.advisors.map((row) => (
                    <tr key={row.advisorId} className="border-t border-line hover:bg-hover">
                      <th scope="row" className="px-3 py-2 text-left font-medium">
                        {row.isHouse ? t("detail.house", { name: row.name }) : row.name}
                      </th>
                      <td className="px-3 py-2 text-right tabular-nums">{row.isHouse ? "—" : formatSplit(row.splitBp, locale)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.grossMinor)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.clawbacksMinor)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.adjustmentsMinor)}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{money(row.shareMinor)}</td>
                      <td className="px-3 py-2 text-right">
                        {row.isHouse ? null : (
                          <Link
                            href={`/app/${orgId}/payouts?advisor=${row.advisorId}&month=${period.month}`}
                            aria-label={t("detail.linesOf", { name: row.name })}
                            className={buttonClasses("ghost", "icon-sm")}
                          >
                            <ChevronRight size={16} {...ICON} />
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line-strong">
                    <th scope="row" colSpan={5} className="px-3 py-2 text-left font-medium">
                      {t("columns.total")}
                    </th>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums" data-testid="payouts-total">
                      {money(payoutsMinor)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="adjustments" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="adjustments" className="text-md font-semibold">
            {t("adjustments.heading")}
          </h2>
          {period.status === "open" ? (
            <AdjustmentDialog orgId={orgId} periodId={period.id} advisors={detail.advisorOptions} snapshots={detail.snapshotOptions} create={actions.createAdjustment} />
          ) : null}
        </div>
        {detail.adjustments.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("adjustments.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
            {detail.adjustments.map((adjustment) => (
              <li key={adjustment.id} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2 text-sm">
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">{adjustment.advisorName}</span>
                  <span className="text-fg-muted">
                    {adjustment.referencesMonth === null
                      ? adjustment.reason
                      : t("adjustments.withReference", { reason: adjustment.reason, month: formatMonth(adjustment.referencesMonth, locale) })}
                  </span>
                </span>
                <span className="tabular-nums">{money(adjustment.amountMinor)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
