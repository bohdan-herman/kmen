"use client";

import { AlertTriangle, Check, CircleHelp, FileSpreadsheet, Loader, WifiOff, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "react-aria-components";

import type { InsurerHint } from "@/features/imports/parser";
import { formatDate, formatFileSize, formatMoneyMinor } from "@/shared/format";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import { type FileEntry, isBusy } from "./import-state";
import type { UploadFailure } from "./upload";

const NONE = "none";

interface FileRowProps {
  entry: FileEntry;
  insurers: InsurerHint[];
  focused: boolean;
  onFocus: () => void;
  onRemove: () => void;
  onChooseInsurer: (insurerId: string) => void;
  onChangeEncoding: (encoding: "utf-8" | "windows-1250") => void;
  onMap: () => void;
  onRetry: () => void;
}

type Tone = "neutral" | "success" | "warning" | "danger" | "progress";

const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-fg-muted",
  success: "text-success-text",
  warning: "text-warning-text",
  danger: "text-danger-text",
  progress: "text-fg-muted",
};

function Glyph({ tone }: { tone: Tone }) {
  switch (tone) {
    case "success":
      return <Check size={16} {...ICON} />;
    case "warning":
      return <CircleHelp size={16} {...ICON} />;
    case "danger":
      return <AlertTriangle size={16} {...ICON} />;
    case "progress":
      return <Loader size={16} {...ICON} className="motion-safe:animate-spin" />;
    case "neutral":
      return <FileSpreadsheet size={16} {...ICON} />;
  }
}

/** One dropped file: name, insurer, rows, status word and the one action it needs (03-components §27). */
export function FileRow({ entry, insurers, focused, onFocus, onRemove, onChooseInsurer, onChangeEncoding, onMap, onRetry }: FileRowProps) {
  const t = useTranslations("Import");
  const locale = useLocale();
  const statement = entry.parsed?.statement ?? null;
  const insurer = insurers.find((item) => item.id === statement?.insurerId);
  const rows = statement === null ? "" : t("rows", { count: statement.rowCount });

  const failureText = (failure: UploadFailure): string => {
    switch (failure.kind) {
      case "totals": {
        const format = (value: number) => (failure.field === "amount" ? formatMoneyMinor(value, locale) : String(value));
        return t(failure.field === "amount" ? "failure.totals" : "failure.rows", { server: format(failure.server), file: format(failure.file) });
      }
      case "period_closed":
        return t("failure.periodClosed");
      case "quota":
        return t("failure.quota");
      case "network":
        return t("failure.network");
      case "unavailable":
        return t("failure.unavailable");
      case "matching":
        return t("failure.matching");
      case "rejected":
        return t("failure.rejected", { code: failure.code });
    }
  };

  let tone: Tone = "neutral";
  let text: string;
  let action: ReactNode = null;
  let progress: number | null = null;
  switch (entry.phase.kind) {
    case "queued":
      text = t("state.queued");
      break;
    case "reading":
      tone = "progress";
      text = t("state.reading");
      break;
    case "unreadable":
      tone = "danger";
      text = t(`failure.${entry.phase.code}`, { size: formatFileSize(entry.sizeBytes, locale) });
      break;
    case "registering":
      tone = "progress";
      text = t("state.registering");
      break;
    case "uploading":
      tone = "progress";
      text = t("state.uploading", { chunk: entry.phase.chunk, total: entry.phase.total });
      progress = (entry.phase.chunk - 1) / entry.phase.total;
      break;
    case "paused":
      tone = "warning";
      text = t("state.paused");
      break;
    case "completing":
      tone = "progress";
      text = t("state.completing");
      break;
    case "matching":
      tone = "progress";
      text = entry.phase.progress === null ? t("state.matchingQueued") : t("state.matching", { step: entry.phase.progress.step, of: entry.phase.progress.of });
      progress = entry.phase.progress === null ? 0 : entry.phase.progress.step / entry.phase.progress.of;
      break;
    case "done": {
      const summary = entry.phase.summary;
      tone = "success";
      text =
        summary === null
          ? t("state.done", { rows: t("rows", { count: entry.phase.rowCount }) })
          : t("state.matched", {
              matched: new Intl.NumberFormat(locale === "cs" ? "cs-CZ" : "en-GB", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
                summary.totalLines === 0 ? 0 : summary.matchedCount / summary.totalLines,
              ),
              exceptions: t("exceptions", { count: summary.exceptionCount }),
            });
      break;
    }
    case "failed":
      tone = "danger";
      text = t("state.failed", { reason: failureText(entry.phase.failure) });
      action = (
        <Button className={buttonClasses("secondary", "sm")} onPress={onRetry}>
          {t("retry")}
        </Button>
      );
      break;
    case "parsed": {
      if (statement === null) {
        text = "";
        break;
      }
      if (statement.status === "needs_mapping") {
        tone = "warning";
        text = t("state.needsMapping");
        action = (
          <Button className={buttonClasses("secondary", "sm")} onPress={onMap}>
            {t("map")}
          </Button>
        );
      } else if (statement.status === "needs_insurer" || statement.insurerId === null) {
        tone = "warning";
        text = t("state.needsInsurer");
        action = (
          <SelectField
            ariaLabel={t("chooseInsurer")}
            options={[{ id: NONE, label: t("chooseInsurer") }, ...insurers.map((item) => ({ id: item.id, label: `${item.shortCode} ${item.name}` }))]}
            selectedKey={NONE}
            onSelectionChange={(key) => key !== NONE && onChooseInsurer(key)}
            size="sm"
          />
        );
      } else if (statement.rowCount === 0) {
        tone = "warning";
        text = t("state.noRows");
      } else if (statement.errorCount > 0) {
        tone = "warning";
        text = t("state.readyErrors", { rows, errors: statement.errorCount });
        action = (
          <Button className={buttonClasses("link", "sm")} onPress={onFocus}>
            {t("show")}
          </Button>
        );
      } else {
        tone = "success";
        text = t("state.ready", { rows });
      }
      break;
    }
  }

  const encodingDoubt = entry.phase.kind === "parsed" && statement?.encodingGuessed === true;
  return (
    <li
      className={`flex flex-col gap-1 border-b border-line px-3 py-2 ${focused ? "bg-selected" : ""}`}
      data-file-id={entry.id}
    >
      <div className="flex items-center gap-2">
        <Button
          onPress={onFocus}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left text-base text-fg"
          aria-current={focused ? "true" : undefined}
          data-file-button
        >
          <span className={`shrink-0 ${TONE_TEXT[tone]}`}>
            <Glyph tone={tone} />
          </span>
          {insurer === undefined ? null : <span className="shrink-0 font-mono text-xs text-fg-muted">{insurer.shortCode}</span>}
          <span className="truncate">{entry.name}</span>
        </Button>
        {isBusy(entry) ? null : (
          <Button aria-label={t("removeFile", { name: entry.name })} className={buttonClasses("ghost", "icon-sm")} onPress={onRemove}>
            <X size={16} {...ICON} />
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-6 text-sm">
        <span className={TONE_TEXT[tone]}>
          {entry.phase.kind === "paused" ? <WifiOff size={14} {...ICON} className="mr-1 inline" /> : null}
          {text}
        </span>
        {action}
      </div>
      {entry.duplicateUploadedAt === null || entry.fromLibrary ? null : (
        <p className="pl-6 text-sm text-fg-muted">{t("state.duplicate", { date: formatDate(new Date(entry.duplicateUploadedAt), locale) })}</p>
      )}
      {encodingDoubt ? (
        <div className="flex flex-wrap items-center gap-2 pl-6 text-sm text-fg-muted">
          <span>{t("state.encodingDoubt")}</span>
          <SelectField
            ariaLabel={t("changeEncoding")}
            options={[
              { id: "windows-1250", label: "Windows-1250" },
              { id: "utf-8", label: "UTF-8" },
            ]}
            selectedKey={statement?.encoding ?? "windows-1250"}
            onSelectionChange={(key) => onChangeEncoding(key === "utf-8" ? "utf-8" : "windows-1250")}
            size="sm"
          />
        </div>
      ) : null}
      {progress === null ? null : (
        <div
          role="progressbar"
          aria-label={text}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="ml-6 h-1 overflow-hidden rounded-full bg-fill"
        >
          <div className="h-full origin-left bg-accent transition-transform duration-(--k-dur-5) ease-standard" style={{ transform: `scaleX(${progress})` }} />
        </div>
      )}
    </li>
  );
}
