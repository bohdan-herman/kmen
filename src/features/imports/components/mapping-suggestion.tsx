"use client";

import { Lightbulb } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, DialogTrigger, Heading, Popover } from "react-aria-components";

import {
  type Confidence,
  type ModelSuggestion,
  maskCell,
  SUGGEST_MAX_COLUMNS,
  SUGGEST_SAMPLE_ROWS,
  type SuggestMappingRequest,
  type SuggestMappingResponse,
} from "@/features/ai/schemas";
import { POPOVER } from "@/shared/ui/menu";
import { buttonClasses, ICON } from "@/shared/ui/styles";

const SLOW_HINT_MS = 3_000;
const CELL_MAX = 120;

/**
 * The request body: header labels as they are, at most 10 sample rows with
 * every cell masked in the tab (ADR 0012, T-AI-02). Exported so a test can
 * prove no unmasked text leaves the browser.
 */
export function buildSuggestRequest(orgId: string, headers: readonly string[], rows: readonly (readonly string[])[]): SuggestMappingRequest {
  const width = Math.min(headers.length, SUGGEST_MAX_COLUMNS);
  return {
    orgId,
    headers: headers.slice(0, width).map((label) => label.slice(0, CELL_MAX)),
    rows: rows.slice(0, SUGGEST_SAMPLE_ROWS).map((row) => Array.from({ length: width }, (_, column) => maskCell(row[column] ?? "").slice(0, CELL_MAX))),
  };
}

type State =
  | { kind: "idle" }
  | { kind: "working"; slow: boolean }
  | { kind: "suggested" }
  | { kind: "unavailable" }
  | { kind: "failed"; retried: boolean }
  | { kind: "budget"; scope: "day" | "month" };

const RESPONSE_STATUSES = new Set(["suggested", "unavailable", "failed", "budget"]);

/** The first day of next month in the user's locale, for "Obnoví se 1. 1. 2027". */
function nextMonthStart(locale: string): string {
  const now = new Date();
  return new Intl.DateTimeFormat(locale === "cs" ? "cs-CZ" : "en-GB", { day: "numeric", month: "numeric", year: "numeric" }).format(new Date(now.getFullYear(), now.getMonth() + 1, 1));
}

/**
 * *Navrhnout mapování* (03 §32, US-13): one button that asks the server for
 * a suggestion and pre-fills the mapper; nothing is saved until the user
 * saves the template. Manual mapping is the normal path, so a refusal or a
 * spent budget is said plainly, without error colour.
 */
export function MappingSuggestion({
  orgId,
  headers,
  rows,
  onSuggested,
}: {
  orgId: string;
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  onSuggested: (suggestion: ModelSuggestion) => void;
}) {
  const t = useTranslations("Import.suggest");
  const locale = useLocale();
  const [state, setState] = useState<State>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);
  const payload = buildSuggestRequest(orgId, headers, rows);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (state.kind !== "working" || state.slow) {
      return undefined;
    }
    const timer = window.setTimeout(() => setState({ kind: "working", slow: true }), SLOW_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [state]);

  const run = async (retried: boolean) => {
    const controller = new AbortController();
    abort.current = controller;
    setState({ kind: "working", slow: false });
    let body: SuggestMappingResponse | null = null;
    try {
      const response = await fetch("/api/ai/suggest-mapping", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const json: unknown = response.ok ? await response.json() : null;
      body = typeof json === "object" && json !== null && "status" in json && RESPONSE_STATUSES.has(String(json.status)) ? (json as SuggestMappingResponse) : null;
    } catch {
      if (controller.signal.aborted) {
        setState({ kind: "idle" });
        return;
      }
    }
    if (body === null || body.status === "failed") {
      setState({ kind: "failed", retried });
    } else if (body.status === "suggested") {
      onSuggested(body.suggestion);
      setState({ kind: "suggested" });
    } else if (body.status === "budget") {
      setState({ kind: "budget", scope: body.scope });
    } else {
      setState({ kind: "unavailable" });
    }
  };

  const working = state.kind === "working";
  const disabled = working || state.kind === "budget" || (state.kind === "failed" && state.retried);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button className={buttonClasses("secondary")} isDisabled={disabled} aria-busy={working} onPress={() => void run(false)}>
          <Lightbulb size={16} {...ICON} />
          {working ? t("working") : t("button")}
        </Button>
        {working ? (
          <button type="button" className={buttonClasses("link")} onClick={() => abort.current?.abort()}>
            {t("cancel")}
          </button>
        ) : null}
      </div>
      <p className="flex flex-wrap items-center gap-1 text-sm text-fg-muted">
        {t("helper")}
        <DialogTrigger>
          <Button className={buttonClasses("link")}>{t("whatIsSent")}</Button>
          <Popover placement="bottom start" offset={4} className={`${POPOVER} max-h-96 max-w-detail overflow-auto p-3`}>
            <Dialog className="flex flex-col gap-2 outline-none">
              <Heading slot="title" className="text-sm font-semibold">
                {t("whatIsSent")}
              </Heading>
              <pre className="font-mono text-xs whitespace-pre-wrap text-fg">{JSON.stringify({ headers: payload.headers, rows: payload.rows }, null, 2)}</pre>
            </Dialog>
          </Popover>
        </DialogTrigger>
      </p>
      <p role="status" className="text-sm text-fg-muted">
        {state.kind === "working" && state.slow ? t("slow") : null}
        {state.kind === "suggested" ? t("suggested") : null}
        {state.kind === "unavailable" || (state.kind === "failed" && state.retried) ? t("unavailable") : null}
        {state.kind === "budget" ? (state.scope === "month" ? t("budgetMonth", { date: nextMonthStart(locale) }) : t("budgetDay")) : null}
      </p>
      {state.kind === "failed" && !state.retried ? (
        <p className="flex flex-wrap items-center gap-1 text-sm text-fg-muted">
          {t("failed")}
          <button type="button" className={buttonClasses("link")} onClick={() => void run(true)}>
            {t("retry")}
          </button>
        </p>
      ) : null}
    </div>
  );
}

/** Confidence under a suggested column (03 §32): word + 3-dot meter; low asks for a check. */
export function ConfidenceBadge({ confidence }: { confidence: Confidence }) {
  const t = useTranslations("Import.suggest");
  const filled = confidence === "high" ? 3 : confidence === "medium" ? 2 : 1;
  return (
    <span className="mt-1 flex items-center gap-1 text-xs text-fg-muted">
      <span>{t(`confidence.${confidence}`)}</span>
      <span aria-hidden="true" className="flex gap-0.5">
        {[1, 2, 3].map((dot) => (
          <span key={dot} className={`size-1.5 rounded-full ${dot <= filled ? "bg-fg-muted" : "bg-line-strong"}`} />
        ))}
      </span>
      {confidence === "low" ? <span className="text-warning-text">{t("check")}</span> : null}
    </span>
  );
}
