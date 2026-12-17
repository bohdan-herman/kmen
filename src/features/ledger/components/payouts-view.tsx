import { ChevronLeft, ChevronRight, Wallet } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { formatCount, formatMoneyMinor, formatMonth } from "@/shared/format";
import { ICON } from "@/shared/ui/styles";

import type { PayoutsDto } from "../server/payouts";
import { AdvisorPicker } from "./advisor-picker";
import { capitalise, formatSplit } from "./ledger-format";

/**
 * Advisor payouts (04-screens §9.3): months on the left, the lines behind
 * the chosen month's total on the right; on phones the months list first
 * and a month replaces it (with a way back). Open months are an estimate.
 */
export async function PayoutsView({ orgId, payouts, monthChosen }: { orgId: string; payouts: PayoutsDto; monthChosen: boolean }) {
  const [t, locale] = await Promise.all([getTranslations("Ledger"), getLocale()]);
  const money = (value: number) => formatMoneyMinor(value, locale);
  const base = `/app/${orgId}/payouts`;
  const hrefFor = (month: string | null) => {
    const params = new URLSearchParams();
    if (payouts.advisorOptions !== null) {
      params.set("advisor", payouts.advisorId);
    }
    if (month !== null) {
      params.set("month", month);
    }
    const query = params.toString();
    return query === "" ? base : `${base}?${query}`;
  };
  const selected = payouts.selected;

  const picker =
    payouts.advisorOptions === null ? null : (
      <AdvisorPicker label={t("payouts.advisor")} options={payouts.advisorOptions} selected={payouts.advisorId} base={base} />
    );

  if (payouts.months.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {picker}
        <div className="flex max-w-prose flex-col items-start gap-2 py-6">
          <Wallet size={20} {...ICON} className="text-fg-subtle" />
          <p className="text-sm text-fg-muted">{t("payouts.empty")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {picker}
      <div className="md:grid md:grid-cols-[minmax(220px,30%)_minmax(0,1fr)] md:gap-6">
        <nav aria-label={t("payouts.months")} className={monthChosen ? "hidden md:block" : ""}>
          <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
            {payouts.months.map((entry) => {
              const current = selected?.month === entry.month;
              return (
                <li key={entry.periodId}>
                  <Link
                    href={hrefFor(entry.month)}
                    aria-current={current ? "page" : undefined}
                    className={`flex items-center gap-3 px-4 py-3 ${current ? "bg-selected" : "hover:bg-hover"}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium">{capitalise(formatMonth(entry.month, locale))}</span>
                      <span className="text-sm text-fg-muted tabular-nums">
                        {t(entry.closed ? "payouts.paid" : "payouts.estimate", { amount: money(entry.shareMinor) })}
                      </span>
                    </span>
                    <ChevronRight size={16} {...ICON} className="shrink-0 text-fg-subtle md:hidden" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {selected === null ? null : (
          <section aria-labelledby="payout-month" className={`flex flex-col gap-4 ${monthChosen ? "" : "hidden md:flex"}`}>
            <Link href={hrefFor(null)} className="flex items-center gap-1 text-sm text-fg-muted md:hidden">
              <ChevronLeft size={16} {...ICON} />
              {t("payouts.back")}
            </Link>
            <div className="flex flex-col gap-1">
              <h2 id="payout-month" className="text-md font-semibold">
                {capitalise(formatMonth(selected.month, locale))}
              </h2>
              <p className="text-2xl font-semibold tabular-nums" data-testid="payout-amount">
                {money(selected.shareMinor)}
              </p>
              <p className="text-sm text-fg-muted">{selected.closed ? t("payouts.closedNote") : t("payouts.estimateNote")}</p>
              <p className="text-sm tabular-nums">
                {t("payouts.breakdown", {
                  commission: money(selected.grossMinor),
                  clawbacks: money(selected.clawbacksMinor),
                  split: formatSplit(selected.splitBp, locale),
                  adjustments: money(selected.adjustmentsMinor),
                })}
              </p>
            </div>

            {selected.adjustments.length === 0 ? null : (
              <div className="flex flex-col gap-1">
                <h3 className="text-base font-semibold">{t("adjustments.heading")}</h3>
                <ul className="flex flex-col gap-1 text-sm">
                  {selected.adjustments.map((adjustment) => (
                    <li key={adjustment.id} className="flex justify-between gap-2">
                      <span>{adjustment.reason}</span>
                      <span className="tabular-nums">{money(adjustment.amountMinor)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-sm text-fg-muted">{t("payouts.lineCount", { count: formatCount(selected.lineCount, locale) })}</p>
            {selected.insurers.map((insurer) => (
              <div key={insurer.insurerCode} className="flex flex-col gap-1">
                <h3 className="flex justify-between gap-2 text-base font-semibold">
                  <span>{insurer.insurerName}</span>
                  <span className="tabular-nums">{money(insurer.totalMinor)}</span>
                </h3>
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full text-sm">
                    <caption className="sr-only">{t("payouts.linesOf", { insurer: insurer.insurerName })}</caption>
                    <thead className="bg-sunken text-left text-fg-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">{t("columns.policy")}</th>
                        <th scope="col" className="px-3 py-2 font-medium">{t("columns.client")}</th>
                        <th scope="col" className="px-3 py-2 font-medium">{t("columns.kind")}</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">{t("columns.amount")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {insurer.lines.map((line) => (
                        <tr key={line.id} className="border-t border-line">
                          <td className="px-3 py-1.5 font-mono">{line.policyNumber}</td>
                          <td className="max-w-48 truncate px-3 py-1.5">{line.clientName}</td>
                          <td className="px-3 py-1.5">{t(`kinds.${line.kind}`)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{money(line.amountMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            {selected.truncated ? <p className="text-sm text-fg-muted">{t("payouts.truncated")}</p> : null}
          </section>
        )}
      </div>
    </div>
  );
}
