"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { formatMonth, formatMonthInSentence } from "@/shared/format";
import { addMonths, isIsoMonth, type IsoMonth } from "@/shared/period";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import { parseSplitPercent } from "../payout";
import type { SplitDto, SplitsDto } from "../server/splits";
import { capitalise, formatSplit } from "./ledger-format";

/** How far back a split can start when no period is closed yet, and how far ahead. */
const MONTHS_BACK = 60;
const MONTHS_AHEAD = 12;

/** The months a split may start in, newest first: from the first open month (or five years back) to a year ahead. */
export function splitMonthOptions(defaultMonth: IsoMonth, earliestMonth: string | null): IsoMonth[] {
  const first = earliestMonth !== null && isIsoMonth(earliestMonth) ? earliestMonth : addMonths(defaultMonth, -MONTHS_BACK);
  const months: IsoMonth[] = [];
  for (let month = addMonths(defaultMonth, MONTHS_AHEAD); month >= first; month = addMonths(month, -1)) {
    months.push(month);
  }
  return months;
}

type SplitError = "split" | "month" | "closedPeriod" | "duplicate" | "failed";

function errorOf(result: Exclude<Result<SplitDto>, { ok: true }>): SplitError {
  if (result.code === "CONFLICT") {
    return "duplicate";
  }
  const fields = result.fieldErrors ?? {};
  if (fields.effectiveFrom?.includes("closed_period") === true) {
    return "closedPeriod";
  }
  if (fields.splitBp !== undefined) {
    return "split";
  }
  return fields.effectiveFrom === undefined ? "failed" : "month";
}

/**
 * Settings › Podíly poradců (roadmap M6.2, ADR 0010): each advisor's split,
 * effective from the first day of a month and never rewriting a closed
 * period. The history shows every change, newest first.
 */
export function SplitsSettings({ orgId, splits, defaultMonth, add }: { orgId: string; splits: SplitsDto; defaultMonth: IsoMonth; add: (input: unknown) => Promise<Result<SplitDto>> }) {
  const t = useTranslations("Ledger");
  const locale = useLocale();
  const online = useOnline();
  const [advisorId, setAdvisorId] = useState(splits.advisors[0]?.advisorId ?? "");
  const [error, setError] = useState<SplitError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  if (splits.advisors.length === 0) {
    return <p className="text-sm text-fg-muted">{t("splits.noAdvisors")}</p>;
  }

  function submit(form: FormData) {
    const splitBp = parseSplitPercent(String(form.get("split") ?? ""));
    const effectiveFrom = String(form.get("effectiveFrom") ?? "");
    setSaved(false);
    if (splitBp === null) {
      setError("split");
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveFrom)) {
      setError("month");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await add({ orgId, advisorId, splitBp, effectiveFrom });
      if (result.ok) {
        setSaved(true);
        return;
      }
      setError(errorOf(result));
    });
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("splits.caption")}</caption>
          <thead className="bg-sunken text-left text-fg-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{t("columns.advisor")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("splits.current")}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("splits.history")}</th>
            </tr>
          </thead>
          <tbody>
            {splits.advisors.map((advisor) => (
              <tr key={advisor.advisorId} className="border-t border-line align-top">
                <th scope="row" className="px-3 py-2 text-left font-medium">{advisor.name}</th>
                <td className="px-3 py-2 text-right tabular-nums">{advisor.current === null ? "—" : formatSplit(advisor.current.splitBp, locale)}</td>
                <td className="px-3 py-2 text-fg-muted">
                  {advisor.history.length === 0
                    ? t("splits.none")
                    : advisor.history.map((split) => t("splits.entry", { split: formatSplit(split.splitBp, locale), month: formatMonthInSentence(split.effectiveFrom, locale) })).join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(new FormData(event.currentTarget));
        }}
        className="flex max-w-form flex-col gap-4"
        aria-labelledby="new-split"
      >
        <h2 id="new-split" className="text-md font-semibold">
          {t("splits.formTitle")}
        </h2>
        <SelectField
          label={t("columns.advisor")}
          options={splits.advisors.map((advisor) => ({ id: advisor.advisorId, label: advisor.name }))}
          selectedKey={advisorId}
          onSelectionChange={setAdvisorId}
        />
        <div className="flex flex-col gap-1">
          <label htmlFor="split-percent" className={LABEL_CLASSES}>
            {t("splits.percent")}
          </label>
          <input id="split-percent" name="split" inputMode="decimal" autoComplete="off" aria-invalid={error === "split"} className={`${INPUT_CLASSES} tabular-nums md:w-40`} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="split-from" className={LABEL_CLASSES}>
            {t("splits.from")}
          </label>
          {/* A native select of months in the UI language; `<input type=month>` follows the browser's locale (M9 review m9). */}
          <select
            id="split-from"
            name="effectiveFrom"
            defaultValue={defaultMonth}
            aria-describedby="split-from-hint"
            aria-invalid={error === "month" || error === "closedPeriod"}
            className={`${INPUT_CLASSES} md:w-56`}
          >
            {splitMonthOptions(defaultMonth, splits.earliestMonth).map((month) => (
              <option key={month} value={month}>
                {capitalise(formatMonth(month, locale))}
              </option>
            ))}
          </select>
          <span id="split-from-hint" className={DESCRIPTION_CLASSES}>
            {splits.earliestMonth === null ? t("splits.fromHint") : t("splits.fromHintClosed", { month: formatMonthInSentence(splits.earliestMonth, locale) })}
          </span>
        </div>
        {error === null ? null : (
          <p role="alert" className={FIELD_ERROR_CLASSES}>
            {t(`splits.errors.${error}`)}
          </p>
        )}
        {saved ? (
          <p role="status" className="text-sm text-success-text">
            {t("splits.saved")}
          </p>
        ) : null}
        <div>
          <button type="submit" disabled={pending || !online} className={buttonClasses("primary")}>
            {t("splits.submit")}
          </button>
        </div>
      </form>
    </div>
  );
}
