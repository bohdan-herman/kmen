"use client";

import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronRight, CircleAlert, CircleCheck, Clock, UserRound } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button, MenuTrigger } from "react-aria-components";

import { formatMoneyMinor, formatMonth } from "@/shared/format";
import { MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { SkeletonBlock } from "@/shared/ui/skeleton";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import { ruleSentence } from "../../explain";
import { type Resolution, RESOLUTIONS } from "../../schemas";
import type { ExceptionDetailDto } from "../../server/exception-detail";
import { formatValues } from "../sentence-values";
import { sourceValues } from "../source-values";
import { Kbd, KIND_ICONS } from "./inbox-list";

/**
 * The detail pane (04-screens §6): what is wrong, why (the explanation
 * sentences), the one decision it needs, the source row and the policy's
 * last five months. Decisions show only to people who may make them; the
 * primary button turns secondary while the bulk bar owns the selection.
 */

export type DetailState = { status: "idle" } | { status: "loading" } | { status: "error" } | { status: "ready"; detail: ExceptionDetailDto };

interface InboxDetailProps {
  orgId: string;
  state: DetailState;
  position: { index: number; count: number } | null;
  /** Decisions are disabled (offline) or hidden (period closed). */
  decisions: "enabled" | "offline" | "hidden";
  bulkActive: boolean;
  onPrev: () => void;
  onNext: () => void;
  onBack: () => void;
  onRetry: () => void;
  onResolve: (resolution: Resolution) => void;
  onAssign: () => void;
  onSnooze: () => void;
  onConfirm: () => void;
  onManual: () => void;
}

export function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 py-6 md:px-8" aria-hidden>
      <SkeletonBlock className="h-4 w-40" />
      <SkeletonBlock className="h-6 w-80" />
      <SkeletonBlock className="h-4 w-full" />
      <SkeletonBlock className="h-4 w-full" />
      <SkeletonBlock className="h-4 w-2/3" />
      <div className="flex gap-2 pt-2">
        <SkeletonBlock className="h-8 w-28" />
        <SkeletonBlock className="h-8 w-28" />
      </div>
    </div>
  );
}

function Decisions({ detail, decisions, bulkActive, ...handlers }: { detail: ExceptionDetailDto } & Pick<InboxDetailProps, "decisions" | "bulkActive" | "onResolve" | "onAssign" | "onSnooze" | "onConfirm" | "onManual">) {
  const t = useTranslations("Inbox");
  if (decisions === "hidden" || detail.status !== "open") {
    return null;
  }
  if (!detail.canDecide) {
    return <p className="mt-2 text-sm text-fg-muted">{t("managerDecides")}</p>;
  }
  const disabled = decisions === "offline";
  const primary = bulkActive ? "secondary" : "primary";
  const lineKind = detail.kind === "unknown_policy" || detail.kind === "suggested_match";
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {detail.kind === "suggested_match" && detail.policy !== null ? (
        <button type="button" disabled={disabled} onClick={handlers.onConfirm} className={buttonClasses(primary)}>
          {t("confirm")}
        </button>
      ) : (
        <button type="button" disabled={disabled} onClick={() => handlers.onResolve("claim_raised")} className={buttonClasses(primary)}>
          {t("resolutions.claim_raised")} <Kbd onAccent={!bulkActive}>C</Kbd>
        </button>
      )}
      <MenuTrigger>
        <Button isDisabled={disabled} className={buttonClasses("secondary")}>
          {t("resolveOther")}
          <ChevronDown size={16} {...ICON} className="text-fg-subtle" />
          <Kbd>E</Kbd>
        </Button>
        <MenuPopover label={t("resolveOther")}>
          {RESOLUTIONS.map((resolution) => (
            <MenuEntry key={resolution} id={resolution} onAction={() => handlers.onResolve(resolution)} textValue={t(`resolutions.${resolution}`)}>
              {t(`resolutions.${resolution}`)}
            </MenuEntry>
          ))}
          {lineKind ? (
            <MenuEntry id="manual" onAction={handlers.onManual} textValue={t("matchManual")}>
              {t("matchManual")}
            </MenuEntry>
          ) : null}
        </MenuPopover>
      </MenuTrigger>
      <span aria-hidden className="mx-1 h-5 w-px bg-line" />
      <button type="button" disabled={disabled} onClick={handlers.onAssign} className={buttonClasses("ghost")}>
        <UserRound size={16} {...ICON} />
        {t("assign")} <Kbd>A</Kbd>
      </button>
      <button type="button" disabled={disabled} onClick={handlers.onSnooze} className={buttonClasses("ghost")}>
        <Clock size={16} {...ICON} />
        {t("snooze")} <Kbd>S</Kbd>
      </button>
      {disabled ? <span className="text-sm text-fg-muted">{t("offlineDisabled")}</span> : null}
    </div>
  );
}

function Figures({ detail }: { detail: ExceptionDetailDto }) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  const expected = detail.expectedMinor;
  const actual = detail.kind === "missing_payment" ? 0 : detail.actualMinor;
  const delta = detail.kind === "missing_payment" && expected !== null ? -expected : detail.deltaMinor;
  if (expected === null && delta === null) {
    return null;
  }
  const cells = [
    { label: t("figures.expected"), value: expected, tone: "" },
    { label: t("figures.actual"), value: actual, tone: "" },
    { label: detail.kind === "missing_payment" ? t("figures.missing") : t("figures.delta"), value: delta, tone: delta !== null && delta < 0 ? "text-danger-text" : "" },
  ];
  return (
    <dl className="mt-6 grid grid-cols-3 border-y border-line">
      {cells.map((cell, index) => (
        <div key={cell.label} className={index === 0 ? "py-3 pr-4" : "border-l border-line px-4 py-3"}>
          <dt className="text-xs text-fg-subtle">{cell.label}</dt>
          <dd className={`mt-0.5 text-lg font-semibold tabular-nums ${cell.tone}`}>{cell.value === null ? "—" : formatMoneyMinor(cell.value, locale)}</dd>
        </div>
      ))}
    </dl>
  );
}

function History({ detail }: { detail: ExceptionDetailDto }) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  if (detail.history.length === 0) {
    return null;
  }
  return (
    <>
      <h3 className="mt-8 text-sm font-medium text-fg">{t("history.title")}</h3>
      <table className="mt-2 w-full">
        <thead>
          <tr className="border-b border-line-strong text-xs text-fg-subtle">
            <th scope="col" className="py-1.5 pr-4 text-left font-medium">
              {t("history.month")}
            </th>
            <th scope="col" className="py-1.5 text-right font-medium">
              {t("history.paid")}
            </th>
            <th scope="col" className="py-1.5 pl-3 text-left font-medium">
              {t("history.state")}
            </th>
          </tr>
        </thead>
        <tbody>
          {[...detail.history].reverse().map((month) => (
            <tr key={month.month} className="border-b border-line">
              <td className="py-1.5 pr-4 text-sm text-fg">{formatMonth(month.month, locale)}</td>
              <td className={`py-1.5 text-right text-sm tabular-nums ${month.paidMinor === null ? "text-danger-text" : "text-fg"}`}>
                {month.paidMinor === null ? t("history.notPaid") : formatMoneyMinor(month.paidMinor, locale)}
              </td>
              <td className="py-1.5 pl-3 text-sm">
                {month.paidMinor === null ? (
                  <span className="inline-flex items-center gap-1 text-danger-text">
                    <CircleAlert size={12} {...ICON} />
                    {t("history.missing")}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-success-text">
                    <CircleCheck size={12} {...ICON} />
                    {t("history.matched")}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function InboxDetail(props: InboxDetailProps) {
  const t = useTranslations("Inbox");
  const tl = useTranslations("Lines");
  const locale = useLocale();
  const { state } = props;

  const nav = (
    <span className="ml-auto flex items-center gap-1">
      <button type="button" onClick={props.onPrev} aria-label={t("prev")} className={buttonClasses("ghost", "icon-sm")}>
        <ArrowUp size={16} {...ICON} />
      </button>
      <button type="button" onClick={props.onNext} aria-label={t("next")} className={buttonClasses("ghost", "icon-sm")}>
        <ArrowDown size={16} {...ICON} />
      </button>
    </span>
  );
  const back = (
    <button type="button" onClick={props.onBack} className={`${buttonClasses("ghost", "sm")} -ml-2 mb-2 xl:hidden`}>
      <ArrowLeft size={16} {...ICON} />
      {t("back")}
    </button>
  );

  if (state.status === "idle") {
    return <p className="px-4 py-6 text-sm text-fg-muted md:px-8">{t("selectHint")}</p>;
  }
  if (state.status === "loading") {
    return <DetailSkeleton />;
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3 px-4 py-6 md:px-8" role="alert">
        {back}
        <p className="text-sm text-fg">{t("detailError")}</p>
        <button type="button" onClick={props.onRetry} className={buttonClasses("secondary", "sm")}>
          {t("retry")}
        </button>
      </div>
    );
  }

  const { detail } = state;
  const Icon = KIND_ICONS[detail.kind];
  const month = formatMonth(detail.period, locale);
  const subject = [detail.policy?.number, detail.policy?.clientName, detail.insurerName, detail.policy?.advisorName].filter((part) => part !== undefined).join(" · ");
  return (
    <div className="px-4 py-6 md:px-8" data-testid="exception-detail">
      {back}
      <div className="flex items-center gap-2 text-sm text-fg-muted">
        <Icon size={16} {...ICON} />
        <span>
          {tl(`exceptionKinds.${detail.kind}`)}
          {props.position === null ? null : ` · ${t("position", { index: props.position.index, count: props.position.count })}`}
        </span>
        {nav}
      </div>
      <h2 className="mt-2 text-xl font-semibold text-fg">{t(`headings.${detail.kind}`, { month })}</h2>
      <p className="mt-1 text-sm text-fg-muted">{subject}</p>

      <Figures detail={detail} />

      <h3 className="mt-6 text-sm font-medium text-fg">{t("why")}</h3>
      <div className="mt-1.5 flex max-w-prose flex-col gap-2 text-md text-fg">
        {detail.explanation.sentences.map((sentence) => (
          <p key={sentence.key}>{tl(sentence.key, formatValues(sentence, locale))}</p>
        ))}
        {detail.rules.length === 0 ? null : (
          <ol className="list-decimal pl-5 text-sm text-fg-muted">
            {detail.rules.map((rule, index) => (
              <li key={`${rule.op}-${index}`}>{tl(ruleSentence(rule).key, ruleSentence(rule).values)}</li>
            ))}
          </ol>
        )}
        {detail.suggestion === null ? null : (
          <p className="text-sm text-fg-muted">
            {t("similarity", {
              name: new Intl.NumberFormat(locale === "cs" ? "cs-CZ" : "en-GB", { maximumFractionDigits: 2 }).format(detail.suggestion.nameScore),
              premium:
                detail.suggestion.premiumDeltaShare === null
                  ? "—"
                  : new Intl.NumberFormat(locale === "cs" ? "cs-CZ" : "en-GB", { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" }).format(detail.suggestion.premiumDeltaShare),
            })}
          </p>
        )}
      </div>

      <h3 className="mt-6 text-sm font-medium text-fg">{t("decision")}</h3>
      <Decisions {...props} detail={detail} />

      {detail.policy === null ? null : (
        <p className="mt-6 text-sm text-fg-muted">
          {detail.policy.isCandidate ? t("candidate") : t("policy")}:{" "}
          <span className="font-mono text-fg">{detail.policy.number}</span> · {detail.policy.clientName} · {t(`products.${detail.policy.productLine}`)} ·{" "}
          {formatMoneyMinor(detail.policy.premiumAnnualMinor, locale)}
        </p>
      )}

      {detail.line === null || Object.keys(detail.line.raw).length === 0 ? null : (
        <table className="mt-6 w-full text-sm">
          <caption className="pb-1 text-left text-fg-muted">{tl("rawCaption")}</caption>
          <tbody>
            {sourceValues(detail.line.raw, { amountMinor: detail.actualMinor, period: detail.period, policyNumber: detail.policy?.number ?? null }, locale).map((cell) => (
              <tr key={cell.label} className="border-t border-line">
                <th scope="row" className="py-1 pr-3 text-left align-top font-normal text-fg-muted">
                  {cell.label}
                </th>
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

      <History detail={detail} />

      {detail.line === null ? null : (
        <div className="mt-4 flex gap-4 text-sm">
          <Link
            href={`/app/${props.orgId}/statements/imports/${detail.line.importId}?line=${detail.line.lineId}`}
            className="flex items-center gap-1 font-medium text-accent-text"
            data-open-source
          >
            {t("openLine", { insurer: detail.insurerName, month })}
            <ChevronRight size={16} {...ICON} />
          </Link>
        </div>
      )}
    </div>
  );
}
