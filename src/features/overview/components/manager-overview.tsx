import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { SeedProgress } from "@/features/demo/components/seed-progress";
import { seedStageOf } from "@/features/demo/schemas";
import { DEADLINE_KINDS } from "@/features/deadlines/schemas";
import { formatCount, formatMoneyMinor, formatMonth, formatPercent } from "@/shared/format";
import { buttonClasses } from "@/shared/ui/styles";

import type { NextStep } from "../next-step";
import type { ManagerFiguresDto, ManagerOverviewDto } from "../server/overview";
import { DeadlineList } from "./deadline-list";
import { Figure, FigureFailed } from "./figure";

/**
 * The manager's overview (04-screens §2): next step, four figures, this
 * week's deadlines and the period that closes next. A block that failed to
 * load says so and offers a retry; the others render (partial state).
 */
/** Figures sit on hairlines, no cards; two per row below desktop (04-screens §2). */
const FIGURES_CLASSES = "grid grid-cols-2 gap-y-6 border-y border-line py-4 lg:grid-cols-4";

export async function ManagerOverview({ orgId, data }: { orgId: string; data: ManagerOverviewDto }) {
  const [t, locale] = await Promise.all([getTranslations("Overview"), getLocale()]);
  const base = `/app/${orgId}`;
  const { figures, seed } = data;
  const month = figures?.period === null || figures === null ? null : figures.period.month;
  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-xl font-semibold">{month === null ? t("title") : `${t("title")} · ${formatMonth(month, locale)}`}</h1>
      {seed?.state === "running" ? (
        <SeedProgress
          label={t("seed.progressLabel")}
          text={t("seed.running", { step: seed.step, of: seed.of, stage: t(`seed.stages.${seedStageOf(seed.step, seed.of)}`) })}
          note={t("seed.leave")}
          step={seed.step}
          of={seed.of}
        />
      ) : null}
      {seed?.state === "failed" ? (
        <p role="alert" className="max-w-prose text-md text-danger-text">
          {t("seed.failed")}
        </p>
      ) : null}
      {data.next === null || seed?.state === "running" ? null : <NextStepLine base={base} step={data.next} />}
      <Figures base={base} figures={figures} deadlines={data.deadlines} />
      <div className="flex flex-col gap-8 lg:grid lg:grid-cols-2">
        <DeadlineList orgId={orgId} deadlines={data.deadlines} />
        <PeriodBlock base={base} figures={figures} />
      </div>
    </div>
  );
}

async function NextStepLine({ base, step }: { base: string; step: NextStep }) {
  const [t, locale] = await Promise.all([getTranslations("Overview"), getLocale()]);
  const line = (() => {
    switch (step.kind) {
      case "import":
        return {
          text: t("next.import", { files: step.files, month: formatMonth(step.month, locale) }),
          action: t("next.importAction", { files: step.files }),
          href: `${base}/statements/import?month=${step.month}`,
        };
      case "exceptions":
        return { text: t("next.exceptions", { count: step.count }), action: t("next.exceptionsAction"), href: `${base}/exceptions` };
      case "missing_statements":
        return {
          text: t("next.missingStatements", { missing: step.missing, month: formatMonth(step.month, locale) }),
          action: t("next.missingStatementsAction"),
          href: `${base}/statements?month=${step.month}`,
        };
      case "close":
        return {
          text: t("next.close", { month: formatMonth(step.month, locale) }),
          action: t("next.closeAction", { month: formatMonth(step.month, locale) }),
          href: `${base}/periods/${step.periodId}`,
        };
      case "upload":
        return { text: t("next.upload"), action: t("next.uploadAction"), href: `${base}/statements` };
    }
  })();
  return (
    <div className="flex flex-col items-start gap-3 md:flex-row md:items-center md:gap-4">
      <p className="text-md text-fg">{line.text}</p>
      <Link href={line.href} className={`${buttonClasses("primary", "md")} w-full shrink-0 md:w-auto`}>
        {line.action}
      </Link>
    </div>
  );
}

async function Figures({ base, figures, deadlines }: { base: string; figures: ManagerFiguresDto | null; deadlines: ManagerOverviewDto["deadlines"] }) {
  const [t, locale] = await Promise.all([getTranslations("Overview"), getLocale()]);
  const kinds = deadlines === null ? [] : DEADLINE_KINDS.flatMap((kind) => (deadlines.byKind[kind] === undefined ? [] : [t(`kindCounts.${kind}`, { count: deadlines.byKind[kind] })]));
  const deadlineFigure =
    deadlines === null ? (
      <FigureFailed label={t("figures.deadlines")} retryHref={base} />
    ) : (
      <Figure
        label={t("figures.deadlines")}
        value={formatCount(deadlines.count, locale)}
        hint={kinds.length === 0 ? t("figures.noneThisWeek") : kinds.join(", ")}
        extra={
          deadlines.overdue === 0 ? null : (
            <Link href={`${base}/deadlines?show=overdue`} className={`${buttonClasses("link")} min-h-(--k-control-sm)`}>
              {t("figures.overdue", { count: deadlines.overdue })}
            </Link>
          )
        }
      />
    );
  if (figures === null) {
    return (
      <dl aria-label={t("figures.label")} className={FIGURES_CLASSES}>
        <FigureFailed label={t("figures.statements")} retryHref={base} />
        <FigureFailed label={t("figures.exceptions")} retryHref={base} />
        {deadlineFigure}
        <FigureFailed label={t("figures.missing")} retryHref={base} />
      </dl>
    );
  }
  const { period } = figures;
  const imported = period !== null && period.lineCount > 0;
  return (
    <dl aria-label={t("figures.label")} className={FIGURES_CLASSES}>
      <Figure
        label={t("figures.statements")}
        value={period === null ? "—" : `${formatCount(period.statementsReceived, locale)} / ${formatCount(period.statementsExpected, locale)}`}
        hint={figures.waitingFiles > 0 ? t("figures.statementsWaiting", { count: figures.waitingFiles }) : period === null ? null : t("figures.statementsImported", { count: period.statementsImported })}
      />
      <Figure
        label={t("figures.exceptions")}
        value={imported || figures.openExceptions > 0 ? formatCount(figures.openExceptions, locale) : "—"}
        hint={imported || figures.openExceptions > 0 ? t("figures.exceptionsOpen") : t("figures.afterImport")}
      />
      {deadlineFigure}
      {/* The payoff figure: large, no colour — it is good news, not a warning (04 §2). */}
      <Figure
        label={t("figures.missing")}
        value={period?.missingCommissionMinor == null ? "—" : formatMoneyMinor(period.missingCommissionMinor, locale)}
        hint={period?.missingCommissionMinor == null ? t("figures.afterImport") : t("figures.missingPeriod", { month: formatMonth(period.month, locale) })}
        extra={period?.shortPaidMinor == null || period.shortPaidMinor === 0 ? null : t("figures.shortPaid", { amount: formatMoneyMinor(period.shortPaidMinor, locale) })}
      />
    </dl>
  );
}

async function PeriodBlock({ base, figures }: { base: string; figures: ManagerFiguresDto | null }) {
  const [t, locale] = await Promise.all([getTranslations("Overview"), getLocale()]);
  if (figures === null) {
    return (
      <section aria-labelledby="overview-period" className="flex flex-col gap-2">
        <h2 id="overview-period" className="text-md font-semibold">
          {t("periodHeading")}
        </h2>
        <p className="text-sm text-fg-muted">{t("periodFailed")}</p>
      </section>
    );
  }
  const { period } = figures;
  if (period === null) {
    return <p className="text-sm text-fg-muted">{t("noOpenPeriod")}</p>;
  }
  const share = formatPercent(period.lineCount === 0 ? 0 : period.matchedCount / period.lineCount, locale);
  return (
    <section aria-labelledby="overview-period" className="flex flex-col items-start gap-2">
      <h2 id="overview-period" className="text-md font-semibold">
        {t("period", { month: formatMonth(period.month, locale) })}
      </h2>
      <p className="text-base text-fg">
        {t(`periodStatus.${period.status}`)} · {t("matchedShare", { percent: share })}
      </p>
      <p className="text-sm text-fg-muted">
        {t("periodStatements", { received: formatCount(period.statementsImported, locale), expected: formatCount(period.statementsExpected, locale) })} ·{" "}
        {t("periodExceptions", { count: formatCount(period.openExceptions, locale) })}
      </p>
      <Link href={`${base}/periods/${period.id}`} className={buttonClasses("secondary", "md")}>
        {t("openPeriod")}
      </Link>
    </section>
  );
}
