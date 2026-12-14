import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { LegalCitation, MissingLegalRule } from "@/features/legal/components/legal-citation";
import { dateOf } from "@/shared/calendar-day";
import { formatDate, formatMoneyMinor, formatMonth } from "@/shared/format";
import { buttonClasses } from "@/shared/ui/styles";

import type { PolicyDetailDto } from "../server/detail";

/** Which sentence describes an audit event of the policy. */
function changeKind(change: PolicyDetailDto["changes"][number]): "create" | "premium" | "advisor" | "update" {
  if (change.action === "policy.create") {
    return "create";
  }
  if (change.field === "premium" || change.field === "advisor") {
    return change.field;
  }
  return "update";
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-fg-subtle">{label}</dt>
      <dd className="text-base text-fg">{children}</dd>
    </div>
  );
}

/**
 * The policy detail (04-screens §7): facts in two columns, the legal citation
 * of the notice dates, commission of the last 12 months, open exceptions and
 * the change history. The same component fills the side panel and the page.
 */
export function PolicyDetail({ orgId, policy, actions }: { orgId: string; policy: PolicyDetailDto; actions?: ReactNode }) {
  const t = useTranslations("Book");
  const locale = useLocale();
  const day = (value: string) => formatDate(dateOf(value), locale);
  const money = (minor: number) => formatMoneyMinor(minor, locale);
  return (
    <article className="flex flex-col gap-6" aria-labelledby={`policy-${policy.id}`}>
      <header className="flex flex-col gap-1">
        <h2 id={`policy-${policy.id}`} className="font-mono text-lg font-semibold break-all">
          {policy.policyNumber}
        </h2>
        <p className="text-md text-fg">{policy.client.name}</p>
        {policy.status === "ended" && policy.endDate !== null ? (
          <p className="text-sm text-fg-muted">{t("endedOn", { date: day(policy.endDate), reason: t(`endReasons.${policy.endReason ?? "other"}`) })}</p>
        ) : null}
        {actions === undefined ? null : <div className="flex flex-wrap gap-2 pt-2">{actions}</div>}
      </header>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <Fact label={t("columns.insurer")}>
          {policy.insurerCode} {policy.insurerName}
        </Fact>
        <Fact label={t("columns.product")}>
          {t(`products.${policy.productLine}`)}
          {policy.vehicleCount > 1 ? ` · ${t("fleet", { count: policy.vehicleCount })}` : null}
        </Fact>
        <Fact label={t("columns.advisor")}>{policy.advisorName}</Fact>
        <Fact label={t("columns.status")}>{t(`statuses.${policy.status}`)}</Fact>
        <Fact label={t("fields.startDate")}>{day(policy.startDate)}</Fact>
        <Fact label={t("detail.period")}>
          {day(policy.currentPeriodStart)} – {day(policy.currentPeriodEnd)}
        </Fact>
        <Fact label={t("columns.premium")}>
          <span className="tabular-nums">{money(policy.premiumAnnualMinor)}</span>
        </Fact>
        <Fact label={t("fields.paymentFrequency")}>{t(`frequencies.${policy.paymentFrequency}`)}</Fact>
        <Fact label={t("columns.notice")}>{policy.noticeDeadline === null ? "—" : day(policy.noticeDeadline)}</Fact>
        <Fact label={t("columns.sendBy")}>{policy.sendByDate === null ? "—" : day(policy.sendByDate)}</Fact>
      </dl>

      {policy.citation !== null ? <LegalCitation citation={policy.citation} /> : null}
      {policy.missingRule ? <MissingLegalRule periodEnd={policy.currentPeriodEnd} /> : null}
      {policy.termKind === "fixed" && policy.status === "active" ? <p className="text-sm text-fg-muted">{t("detail.fixedTerm")}</p> : null}

      <section className="flex flex-col gap-2" aria-labelledby={`history-${policy.id}`}>
        <h3 id={`history-${policy.id}`} className="text-md font-semibold">
          {t("detail.history")}
        </h3>
        {policy.history.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("detail.noHistory")}</p>
        ) : (
          <table className="w-full max-w-form text-sm wrap-anywhere">
            <thead>
              <tr className="text-xs text-fg-subtle">
                <th scope="col" className="py-1 text-left font-medium">
                  {t("detail.month")}
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  {t("detail.expected")}
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  {t("detail.received")}
                </th>
              </tr>
            </thead>
            <tbody>
              {policy.history.map((row) => {
                const short = row.expectedMinor !== null && row.receivedMinor < row.expectedMinor;
                return (
                  <tr key={row.month} className="border-t border-line">
                    <td className="py-1">{formatMonth(row.month, locale)}</td>
                    <td className="py-1 text-right tabular-nums">{row.expectedMinor === null ? "—" : money(row.expectedMinor)}</td>
                    <td className={`py-1 text-right tabular-nums ${short ? "text-danger-text" : ""}`}>{money(row.receivedMinor)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {policy.openExceptions.length > 0 ? (
        <section className="flex flex-col gap-2" aria-labelledby={`exceptions-${policy.id}`}>
          <h3 id={`exceptions-${policy.id}`} className="text-md font-semibold">
            {t("detail.openExceptions", { count: policy.openExceptions.length })}
          </h3>
          <ul className="flex flex-col gap-1 text-sm">
            {policy.openExceptions.map((exception) => (
              <li key={exception.id}>
                <Link href={`/app/${orgId}/exceptions?${new URLSearchParams({ period: exception.month, q: policy.policyNumber }).toString()}`} className={buttonClasses("link")}>
                  {t(`exceptionKinds.${exception.kind}`)} · {formatMonth(exception.month, locale)}
                  {exception.deltaMinor === null ? null : <span className="tabular-nums"> · {money(exception.deltaMinor)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {policy.note === null ? null : (
        <section className="flex flex-col gap-1">
          <h3 className="text-md font-semibold">{t("fields.note")}</h3>
          <p className="text-sm whitespace-pre-line text-fg-muted">{policy.note}</p>
        </section>
      )}

      {policy.changes.length > 0 ? (
        <section className="flex flex-col gap-2" aria-labelledby={`changes-${policy.id}`}>
          <h3 id={`changes-${policy.id}`} className="text-md font-semibold">
            {t("detail.changes")}
          </h3>
          <ul className="flex flex-col gap-1 text-sm text-fg-muted">
            {policy.changes.map((change) => (
              <li key={`${change.at}-${change.action}`}>
                {t(`detail.actions.${changeKind(change)}`, {
                  name: change.actorName ?? t("detail.someone"),
                  date: formatDate(new Date(change.at), locale),
                })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}
