"use client";

import { CircleCheck, Inbox as InboxIcon, Info, Lock } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { formatCount, formatMonth } from "@/shared/format";
import { Banner } from "@/shared/ui/banner";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import type { InboxQuery } from "../../schemas";
import type { InboxDto } from "../../server/inbox";

/**
 * The inbox's states around the list (04-screens §6): matching still
 * running (partial), a closed period, first run, no results for the
 * filters, and inbox zero with what was resolved this period.
 */

const FILTER_KEYS = ["insurer", "kind", "advisor", "assignee", "q", "snoozed"] as const;

export function InboxStatus({ inbox, openCount, rematching, query, orgId }: { inbox: InboxDto; openCount: number; rematching: boolean; query: InboxQuery; orgId: string }) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  const month = formatMonth(inbox.period, locale);
  const filtered = FILTER_KEYS.some((key) => query[key] !== undefined);

  const banners = (
    <>
      {inbox.matchingInsurers.length === 0 ? null : (
        <div role="status">
          <Banner tone="info" icon={<Info size={16} {...ICON} />}>
            {t("partial", { insurers: new Intl.ListFormat(locale === "cs" ? "cs-CZ" : "en-GB", { type: "conjunction" }).format(inbox.matchingInsurers) })}
          </Banner>
        </div>
      )}
      {inbox.periodClosed ? (
        <Banner tone="neutral" icon={<Lock size={16} {...ICON} />}>
          {t("periodClosed")}
        </Banner>
      ) : null}
    </>
  );

  if (openCount > 0 || rematching) {
    return banners;
  }

  let body;
  if (!inbox.hasImports || (inbox.isManager && inbox.totalLines === 0 && !filtered)) {
    // Inbox zero only for a month that has lines; before its first statement the next step is the import (M9 review M16).
    body = (
      <div className="flex max-w-prose flex-col items-start gap-2">
        <InboxIcon size={20} {...ICON} className="text-fg-subtle" />
        <h2 className="text-md font-semibold">{t("firstRun.title")}</h2>
        {inbox.waitingFiles > 0 ? (
          // Statements uploaded for the month but not imported yet: the import is one click away (M9 re-check R7).
          <>
            <p className="text-sm text-fg-muted">{t("firstRun.waiting", { month, count: inbox.waitingFiles })}</p>
            <Link href={`/app/${orgId}/statements/import?month=${inbox.period}&waiting=1`} className={buttonClasses("primary")}>
              {t("firstRun.importWaiting", { count: inbox.waitingFiles })}
            </Link>
          </>
        ) : (
          <>
            <p className="text-sm text-fg-muted">{inbox.hasImports ? t("firstRun.noLines", { month }) : t("firstRun.body")}</p>
            <Link href={`/app/${orgId}/statements/import`} className={buttonClasses("primary")}>
              {t("firstRun.action")}
            </Link>
          </>
        )}
      </div>
    );
  } else if (filtered) {
    body = (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-fg">{t("noResults")}</p>
        <Link href={`/app/${orgId}/exceptions?period=${inbox.period}`} className={buttonClasses("secondary", "sm")}>
          {t("filters.clear")}
        </Link>
      </div>
    );
  } else if (!inbox.isManager) {
    body = <p className="text-sm text-fg">{t("zero.advisor")}</p>;
  } else {
    const summary = [
      ...Object.entries(inbox.resolved).map(([resolution, count]) => t("zero.resolvedPart", { resolution, count: formatCount(count, locale) })),
      ...(inbox.rulesCreated === 0 ? [] : [t("zero.rulesPart", { count: formatCount(inbox.rulesCreated, locale) })]),
    ];
    body = (
      <div className="flex max-w-prose flex-col items-start gap-2">
        <CircleCheck size={20} {...ICON} className="text-success-text" />
        <h2 className="text-md font-semibold">{t("zero.title")}</h2>
        <p className="text-sm text-fg-muted">{t("zero.body", { lines: formatCount(inbox.totalLines, locale), month })}</p>
        {summary.length === 0 ? null : <p className="text-sm text-fg-muted">{summary.join(" · ")}</p>}
        {inbox.periodClosed || !inbox.periodEnded ? null : (
          <Link href={`/app/${orgId}/periods?month=${inbox.period}`} className={buttonClasses("primary")}>
            {t("zero.close", { month })}
          </Link>
        )}
      </div>
    );
  }
  return (
    <>
      {banners}
      <div className="px-4 py-8 md:px-5 xl:px-6">{body}</div>
    </>
  );
}
