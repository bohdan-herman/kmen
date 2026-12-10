import { Landmark } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { dateOf } from "@/shared/calendar-day";
import { formatDate } from "@/shared/format";
import { ICON } from "@/shared/ui/styles";

import type { NoticeCitation } from "../citation";

/**
 * Legal rule citation (03 §31, US-51): the rule, its paraphrase, the
 * computation step by step, "not legal advice", and the source one click
 * away with the day it was verified. Renders on the server and the client.
 */
export function LegalCitation({ citation }: { citation: NoticeCitation }) {
  const t = useTranslations("Legal");
  const locale = useLocale();
  const day = (value: string) => formatDate(dateOf(value), locale);
  const { rule } = citation;
  return (
    <div className="flex gap-2 text-sm">
      <Landmark size={16} {...ICON} className="mt-0.5 shrink-0 text-fg-subtle" />
      <div className="flex max-w-prose flex-col gap-1">
        <p>
          <span className="font-medium">{t(`labels.${rule.code}`)}</span> {t(`rules.${rule.code}`, { weeks: rule.noticeWeeks })}
        </p>
        <p className="text-fg-muted">
          {t("computation", {
            periodEnd: day(citation.periodEnd),
            deadline: day(citation.noticeDeadline),
            sendBy: day(citation.sendByDate),
            days: citation.marginDays,
          })}
          {citation.holidaysSkipped.length > 0 ? ` ${t("holidays", { days: citation.holidaysSkipped.map(day).join(", "), count: citation.holidaysSkipped.length })}` : null}
        </p>
        <p className="text-fg-muted">
          {t("notAdvice")}{" "}
          <a href={rule.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-accent-text underline-offset-2 hover:underline">
            {t("source")} ↗<span className="sr-only"> {t("newWindow")}</span>
          </a>{" "}
          · {t("verified", { date: day(rule.verifiedOn) })}
        </p>
      </div>
    </div>
  );
}

/** Partial state (04-screens §10): the law table has no rule for the date — say so instead of guessing. */
export function MissingLegalRule({ periodEnd }: { periodEnd: string }) {
  const t = useTranslations("Legal");
  return <p className="text-sm text-warning-text">{t("missingRule", { year: periodEnd.slice(0, 4) })}</p>;
}
