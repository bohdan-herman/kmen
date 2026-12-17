import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { formatDate, formatMoneyMinor, formatMonth } from "@/shared/format";
import { buttonClasses } from "@/shared/ui/styles";

import { explainLine, rulesOf, ruleSentence } from "../explain";
import type { ImportFactsDto, ImportLineDto, LineDetailDto } from "../server/import-view";
import { formatValues, intlLocale } from "./sentence-values";
import { sourceValues } from "./source-values";

/**
 * The import summary (04-screens §5): the facts line, a proportion bar,
 * open exceptions by kind, the lines table (rows link to `?line=` so the
 * explanation opens without client code and works with Enter), and the
 * explanation panel (03-components §30) with the raw source cells.
 */

/** Inbox order (04-screens §6). */
const EXCEPTION_KINDS = ["missing_payment", "amount_mismatch", "unexpected_clawback", "unknown_policy", "suggested_match", "duplicate_line"] as const;

/** `inboxHref`: the inbox filtered to this import's insurer and month (managers see it after matching). */
export function ImportHeader({ facts, downloadHref, inboxHref = null }: { facts: ImportFactsDto; downloadHref: string | null; inboxHref?: string | null }) {
  const t = useTranslations("Lines");
  const locale = useLocale();
  const share = facts.totalLines === 0 ? 0 : facts.byStatus.matched / facts.totalLines;
  const percent = new Intl.NumberFormat(intlLocale(locale), { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const exceptionLines = facts.byStatus.suggested + facts.byStatus.unmatched;
  const segments = [
    { key: "matched", count: facts.byStatus.matched, className: "fill-success-solid" },
    { key: "exceptions", count: exceptionLines, className: "fill-warning-solid" },
    { key: "ignored", count: facts.byStatus.ignored, className: "fill-fg-subtle" },
  ];
  const total = Math.max(facts.totalLines, 1);
  let offset = 0;
  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-xl font-semibold">{t("title", { insurer: facts.insurerName, month: formatMonth(facts.month, locale) })}</h1>
        {/* The page's actions in one row beside the title (04 §5, M9 review m2). */}
        <div className="flex flex-wrap items-center gap-2">
          {downloadHref === null ? null : (
            <a href={downloadHref} className={buttonClasses("secondary")} download>
              {t("download")}
            </a>
          )}
          {facts.openExceptions === 0 || inboxHref === null ? null : (
            <Link href={inboxHref} className={buttonClasses("primary")}>
              {t("openExceptions", { count: facts.openExceptions })}
            </Link>
          )}
        </div>
      </div>
      <p className="text-sm text-fg-muted tabular-nums">
        {[
          t("rows", { count: facts.totalLines }),
          facts.status === "ready" ? t("matchedShare", { share: percent.format(share) }) : t("matchingNow", { step: facts.job?.progress?.step ?? 0, of: facts.job?.progress?.of ?? 8 }),
          facts.templateName === null ? null : t("template", { name: facts.templateName, version: facts.templateVersion ?? 1 }),
          t("rulesVersion", { version: facts.rulesVersion }),
          facts.uploadedBy === null ? t("uploadedAt", { date: formatDate(new Date(facts.createdAt), locale) }) : t("uploadedBy", { name: facts.uploadedBy, date: formatDate(new Date(facts.createdAt), locale) }),
        ]
          .filter((part) => part !== null)
          .join(" · ")}
      </p>
      <svg role="img" aria-label={t("proportion", { matched: facts.byStatus.matched, exceptions: exceptionLines, ignored: facts.byStatus.ignored })} className="h-2 w-full max-w-xl overflow-hidden rounded-full bg-fill" viewBox={`0 0 ${total} 1`} preserveAspectRatio="none">
        {segments.map((segment) => {
          const x = offset;
          offset += segment.count;
          return segment.count === 0 ? null : <rect key={segment.key} x={x} y={0} width={segment.count} height={1} className={segment.className} />;
        })}
      </svg>
      {facts.openExceptions === 0 ? null : (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label={t("exceptionsByKind")}>
          {EXCEPTION_KINDS.filter((kind) => (facts.openExceptionsByKind[kind] ?? 0) > 0).map((kind) => (
            <li key={kind} className="tabular-nums">
              <span className="text-fg-muted">{t(`exceptionKinds.${kind}`)}</span> {facts.openExceptionsByKind[kind]}
            </li>
          ))}
        </ul>
      )}
    </header>
  );
}

function StatusCell({ line }: { line: ImportLineDto }) {
  const t = useTranslations("Lines");
  if (line.exceptionKind !== null) {
    return <span className="text-warning-text">{t(`exceptionKinds.${line.exceptionKind}`)}</span>;
  }
  return <span className={line.matchStatus === "matched" ? "text-success-text" : "text-fg-muted"}>{t(`statuses.${line.matchStatus}`)}</span>;
}

export function LinesTable({ lines, lineHref, selectedId, matching }: { lines: ImportLineDto[]; lineHref: (lineId: string) => string; selectedId: string | null; matching: boolean }) {
  const t = useTranslations("Lines");
  const ti = useTranslations("Import");
  const locale = useLocale();
  if (lines.length === 0) {
    return <p className="text-sm text-fg-muted">{t("empty")}</p>;
  }
  const money = (value: number | null) => (value === null ? "—" : formatMoneyMinor(value, locale));
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-sm">
        <caption className="sr-only">{t("tableCaption")}</caption>
        <thead className="bg-sunken text-left text-fg-muted">
          <tr>
            <th scope="col" className="sticky left-0 bg-sunken px-2 py-2 text-right font-medium">#</th>
            <th scope="col" className="px-2 py-2 font-medium">{t("columns.policy")}</th>
            <th scope="col" className="px-2 py-2 font-medium">{t("columns.client")}</th>
            <th scope="col" className="px-2 py-2 font-medium">{t("columns.kind")}</th>
            <th scope="col" className="px-2 py-2 font-medium">{t("columns.date")}</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">{t("columns.premium")}</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">{t("columns.amount")}</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">{t("columns.expected")}</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">{t("columns.delta")}</th>
            <th scope="col" className="px-2 py-2 font-medium">{t("columns.status")}</th>
            <th scope="col" className="px-2 py-2 font-medium">{t("columns.method")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.lineId} className={`border-t border-line ${line.lineId === selectedId ? "bg-selected" : "hover:bg-hover"}`}>
              <td className="sticky left-0 bg-canvas px-2 py-1 text-right text-fg-muted tabular-nums">{line.lineNo}</td>
              <td className="max-w-48 truncate px-2 py-1 font-mono" title={line.policyNumberRaw}>
                <Link href={lineHref(line.lineId)} scroll={false} className="text-fg underline-offset-2 hover:underline" aria-current={line.lineId === selectedId ? "true" : undefined}>
                  {line.policyNumberRaw}
                </Link>
              </td>
              <td className="max-w-48 truncate px-2 py-1">{line.clientNameRaw ?? "—"}</td>
              <td className="px-2 py-1">{ti(`kinds.${line.kind}`)}</td>
              <td className="px-2 py-1 tabular-nums">{line.lineDate === null ? "—" : formatDate(new Date(`${line.lineDate}T00:00:00Z`), locale)}</td>
              <td className="px-2 py-1 text-right tabular-nums">{money(line.premiumBaseMinor)}</td>
              <td className="px-2 py-1 text-right tabular-nums">{money(line.amountMinor)}</td>
              <td className="px-2 py-1 text-right tabular-nums">{money(line.expectedAmountMinor)}</td>
              <td className="px-2 py-1 text-right tabular-nums">{line.expectedAmountMinor === null ? "—" : line.amountMinor === line.expectedAmountMinor ? "" : money(line.amountMinor - line.expectedAmountMinor)}</td>
              <td className="px-2 py-1">{matching ? t("matchingCell") : <StatusCell line={line} />}</td>
              <td className="px-2 py-1 text-fg-muted">{line.matchMethod === null ? "—" : t(`methods.${line.matchMethod}`)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ExplanationPanel({ line, month, closeHref }: { line: LineDetailDto; month: string; closeHref: string }) {
  const t = useTranslations("Lines");
  const locale = useLocale();
  const explanation = explainLine(line.reason, line.amountMinor);
  const rules = rulesOf(line.reason);
  const cells = sourceValues(line.raw, { amountMinor: line.amountMinor, period: month, policyNumber: line.policyNumber, lineDate: line.lineDate, premiumBaseMinor: line.premiumBaseMinor }, locale);
  return (
    <aside aria-labelledby="explanation-title" className="flex w-full flex-col gap-4 rounded-lg border border-line bg-raised p-4 lg:w-120 lg:shrink-0">
      <div className="flex items-start justify-between gap-2">
        <h2 id="explanation-title" className="text-md font-semibold">
          {line.exceptionKind === null ? t("whyLine", { line: line.lineNo }) : t("whyException")}
        </h2>
        <Link href={closeHref} scroll={false} className={buttonClasses("ghost", "sm")}>
          {t("close")}
        </Link>
      </div>
      <div className="flex max-w-prose items-start justify-between gap-4">
        <div className="flex flex-col gap-2 text-md">
          {explanation.sentences.map((sentence) => (
            <p key={sentence.key}>{t(sentence.key, formatValues(sentence, locale))}</p>
          ))}
          {rules.length === 0 ? null : (
            <ol className="list-decimal pl-5 text-sm text-fg-muted">
              {rules.map((rule, index) => (
                <li key={`${rule.op}-${index}`}>{t(ruleSentence(rule).key, ruleSentence(rule).values)}</li>
              ))}
            </ol>
          )}
          {line.policyNumber === null ? null : <p className="text-sm text-fg-muted">{t("policy", { number: line.policyNumber })}</p>}
        </div>
        {explanation.deltaMinor === null ? null : <p className="shrink-0 text-md font-semibold tabular-nums">{formatMoneyMinor(explanation.deltaMinor, locale)}</p>}
      </div>
      {cells.length === 0 ? null : (
        <table className="w-full text-sm wrap-anywhere">
          <caption className="pb-1 text-left text-fg-muted">{t("rawCaption")}</caption>
          <tbody>
            {cells.map((cell) => (
              <tr key={cell.label} className="border-t border-line">
                <th scope="row" className="py-1 pr-3 text-left align-top font-normal text-fg-muted">{cell.label}</th>
                <td className="py-1 break-all">
                  {cell.parsed === null ? (
                    <span className="font-mono">{cell.raw}</span>
                  ) : (
                    <>
                      <span className="block tabular-nums">{cell.parsed}</span>
                      <span className="block font-mono text-xs text-fg-muted">{cell.raw}</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </aside>
  );
}
