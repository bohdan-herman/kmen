"use client";

import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Button } from "react-aria-components";

import type { ChosenMapping, InsurerHint, TemplateCandidate } from "@/features/imports/parser";
import type { Encoding, MappingSpec } from "@/features/imports/schemas";
import { formatMoneyMinor } from "@/shared/format";
import { buttonClasses, ICON } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";

import { StatementDropZone } from "./dropzone";
import { FileRow } from "./file-row";
import { type FileEntry, importReducer, importTotals, initialImportState, isBusy, isImportable, newEntry } from "./import-state";
import { MapperDialog } from "./mapper-dialog";
import { combineSummaries, type MatchSummary, matchedShare, pollMatching } from "./match-poll";
import { createParserClient, type ParserClient } from "./parser-client";
import { PreviewTable } from "./preview-table";
import { uploadStatement } from "./upload";

type SaveTemplate = (
  orgId: string,
  input: { insurerId: string; name: string; spec: MappingSpec },
) => Promise<{ ok: true; value: { templateId: string } } | { ok: false; code: string }>;

interface ImportWorkbenchProps {
  orgId: string;
  month: string;
  monthLabel: string;
  libraryHref: string;
  /** Prefix of the summary page of one import (04-screens §5): `{importsHref}/{importId}`. */
  importsHref: string;
  insurers: InsurerHint[];
  templates: TemplateCandidate[];
  /** Stored originals to load from the library instead of dropping them (`?waiting=1`). */
  waiting: { fileId: string; name: string }[];
  saveTemplate: SaveTemplate;
  /** The mapper offers *Navrhnout mapování* (ADR 0012 feature flag). */
  aiSuggestions: boolean;
}

function waitForOnline(): Promise<void> {
  return new Promise((resolve) => window.addEventListener("online", () => resolve(), { once: true }));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The mapping a parsed file was read with, so an encoding change keeps it. */
function currentMapping(entry: FileEntry): ChosenMapping | null {
  const statement = entry.parsed?.statement;
  if (statement?.status !== "ready" || statement.spec === null || statement.insurerId === null) {
    return null;
  }
  return { templateId: statement.templateId, insurerId: statement.insurerId, spec: statement.spec };
}

/**
 * The import page (04-screens §4, US-11): files are read in the parser
 * worker as soon as they are dropped, each one progresses on its own, and
 * nothing is uploaded until the manager has seen the preview and pressed
 * Import. Uploads resume after a dropped connection (ADR 0008).
 */
export function ImportWorkbench({ orgId, month, monthLabel, libraryHref, importsHref, insurers, templates: initialTemplates, waiting, saveTemplate, aiSuggestions }: ImportWorkbenchProps) {
  const t = useTranslations("Import");
  const locale = useLocale();
  const [state, dispatch] = useReducer(importReducer, initialImportState);
  const [templates, setTemplates] = useState(initialTemplates);
  // Module workers exist in every current browser; the check only runs after hydration (no `Worker` on the server).
  const supported = !useHydrated() || typeof Worker !== "undefined";
  const [mapping, setMapping] = useState<string | null>(null);
  /** Files in the running import: the button keeps its count while they leave the ready state (M9 review m3). */
  const [running, setRunning] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const parser = useRef<ParserClient | null>(null);

  useEffect(() => {
    if (typeof Worker === "undefined") {
      return;
    }
    const client = createParserClient();
    parser.current = client;
    return () => client.dispose();
  }, []);

  // The workers load while the person is still choosing files.
  const warmParser = useCallback(() => parser.current?.warm(), []);

  const readFiles = useCallback(
    (files: File[], fromLibrary = false) => {
      const client = parser.current;
      const entries = files.map((file) => newEntry(file, crypto.randomUUID(), crypto.randomUUID(), fromLibrary));
      dispatch({ type: "add", entries });
      if (client === null) {
        return;
      }
      // One file per worker at a time, in the order dropped: the first previews show soonest
      // and each request's watchdog times only its own file.
      const queue = entries.filter((item) => item.phase.kind === "queued");
      const lane = async () => {
        for (let entry = queue.shift(); entry !== undefined; entry = queue.shift()) {
          dispatch({ type: "reading", id: entry.id });
          const started = performance.now();
          const reply = await client.parse(entry.id, entry.file, { templates, insurers });
          if (reply.ok) {
            dispatch({ type: "parsed", id: entry.id, parsed: reply.value, ms: performance.now() - started });
            setAnnouncement(`${entry.name}: ${t("steps.parsed")}`);
          } else {
            dispatch({ type: "unreadable", id: entry.id, code: reply.code });
          }
        }
      };
      void Promise.all(Array.from({ length: client.lanes }, lane));
    },
    [templates, insurers, t],
  );

  // The library's waiting files: fetched through the authorised download route and read like dropped ones.
  const loadedWaiting = useRef(false);
  useEffect(() => {
    if (loadedWaiting.current || waiting.length === 0 || parser.current === null) {
      return;
    }
    loadedWaiting.current = true;
    void Promise.all(
      waiting.map(async ({ fileId, name }) => {
        const response = await fetch(`/api/files/${fileId}?orgId=${encodeURIComponent(orgId)}`, { credentials: "same-origin" });
        return response.ok ? new File([await response.blob()], name) : null;
      }),
    ).then((files) =>
      readFiles(
        files.filter((file): file is File => file !== null),
        true,
      ),
    );
  }, [waiting, orgId, readFiles]);

  const remap = useCallback(async (id: string, chosen: ChosenMapping | null, encoding: Encoding | null) => {
    const client = parser.current;
    if (client === null) {
      return;
    }
    dispatch({ type: "reading", id });
    const reply = await client.remap(id, chosen, encoding);
    if (reply.ok) {
      dispatch({ type: "parsed", id, parsed: reply.value, ms: null });
    } else {
      dispatch({ type: "unreadable", id, code: reply.code });
    }
  }, []);

  /**
   * Uploads one file and hands back the wait for its matching, not yet
   * started. Matching runs on the queue, so the next upload need not wait for
   * it (an 11-file month would otherwise wait out eleven batch windows in a
   * row); the waits poll one import at a time, because every poll counts
   * against the per-user `RL_INGEST` limit (architecture §9.1).
   */
  const upload = useCallback(
    async (entry: FileEntry): Promise<() => Promise<void>> => {
      const client = parser.current;
      const statement = entry.parsed?.statement;
      if (client === null || entry.parsed === null || statement === undefined || statement.insurerId === null) {
        return async () => {};
      }
      const result = await uploadStatement(
        {
          orgId,
          insurerId: statement.insurerId,
          month,
          fileName: entry.name,
          fileKind: statement.fileKind,
          file: entry.file,
          sizeBytes: entry.sizeBytes,
          sha256: entry.parsed.fileSha256,
          mappingTemplateId: statement.templateId,
          encoding: statement.encoding,
          rowCount: statement.rowCount,
          chunkCount: statement.chunkCount,
          amountTotalMinor: statement.amountTotalMinor,
          skippedRowCount: statement.errorCount,
          idempotencyKey: entry.idempotencyKey,
        },
        {
          fetch: (input, init) => fetch(input, init),
          chunk: async (index) => {
            const reply = await client.chunk(entry.id, index);
            return reply.ok ? reply.value : null;
          },
          isOnline: () => navigator.onLine,
          waitForOnline,
          sleep,
          onEvent: (event) => dispatch({ type: "upload", id: entry.id, event }),
        },
      );
      if (!result.ok) {
        dispatch({ type: "failed", id: entry.id, failure: result.failure });
        return async () => {};
      }
      dispatch({ type: "matching", id: entry.id, importId: result.importId, rowCount: result.rowCount });
      setAnnouncement(`${entry.name}: ${t("steps.uploaded")}`);
      return async () => {
        const outcome = await pollMatching(orgId, result.importId, {
          fetch: (input, init) => fetch(input, init),
          sleep,
          now: () => Date.now(),
          onProgress: (progress) => dispatch({ type: "matchProgress", id: entry.id, progress }),
        });
        if (outcome.kind === "failed") {
          dispatch({ type: "failed", id: entry.id, failure: { kind: "matching" } });
          return;
        }
        const summary = outcome.kind === "ready" ? outcome.summary : null;
        dispatch({ type: "done", id: entry.id, importId: result.importId, rowCount: result.rowCount, summary });
        setAnnouncement(`${entry.name}: ${t("steps.done")}`);
      };
    },
    [orgId, month, t],
  );

  const importAll = useCallback(async () => {
    const importable = state.files.filter(isImportable);
    setRunning(importable.length);
    const waits: (() => Promise<void>)[] = [];
    for (const entry of importable) {
      waits.push(await upload(entry));
    }
    for (const wait of waits) {
      await wait();
    }
    setRunning(null);
  }, [state.files, upload]);

  const totals = importTotals(state.files);
  const focused = state.files.find((entry) => entry.id === state.focusedId) ?? null;
  const mappingEntry = state.files.find((entry) => entry.id === mapping) ?? null;
  const doneFiles = state.files.filter((entry) => entry.phase.kind === "done");
  const busy = running !== null || state.files.some(isBusy);
  // After an import the summary leads; the header button returns only when new files are ready (M9 review M3).
  const summaryShown = doneFiles.length > 0 && !busy;

  // ⌘↵ / Ctrl+↵ imports; `m` maps the focused file (04-screens §4 keyboard).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && totals.files > 0 && !busy) {
        event.preventDefault();
        void importAll();
      } else if (!typing && event.key === "m" && focused?.parsed?.statement.status === "needs_mapping") {
        setMapping(focused.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [totals.files, busy, importAll, focused]);

  // ↑/↓ move between files (04-screens §4 keyboard).
  const onListKey = (event: React.KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-file-button]")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (next !== undefined) {
      event.preventDefault();
      next.focus();
      next.click();
    }
  };

  const saveMapping = async (entry: FileEntry, insurerId: string, name: string, spec: MappingSpec): Promise<boolean> => {
    const saved = await saveTemplate(orgId, { insurerId, name, spec });
    if (!saved.ok) {
      return false;
    }
    setTemplates((previous) => [...previous, { templateId: saved.value.templateId, insurerId, name, version: 1, spec }]);
    await remap(entry.id, { templateId: saved.value.templateId, insurerId, spec }, null);
    return true;
  };

  if (!supported) {
    return <p className="max-w-prose text-md text-fg-muted">{t("unsupportedBrowser")}</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="text-xl font-semibold">{t("title", { month: monthLabel })}</h1>
        {summaryShown && totals.files === 0 ? null : (
          <div className="flex gap-2">
            <Link href={libraryHref} className={buttonClasses("secondary")}>
              {t("cancel")}
            </Link>
            <Button className={buttonClasses("primary")} isDisabled={totals.files === 0 || busy} onPress={() => void importAll()} aria-busy={running !== null}>
              {t("importCount", { count: running ?? totals.files })}
            </Button>
          </div>
        )}
      </div>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {summaryShown ? <ImportSummary files={doneFiles} insurers={insurers} libraryHref={libraryHref} importsHref={importsHref} inboxHref={`/app/${orgId}/exceptions?period=${month}`} /> : null}

      {state.files.length === 0 ? (
        <StatementDropZone onFiles={readFiles} onIntent={warmParser} compact={false} />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
          <section aria-labelledby="files-title" className="flex flex-col gap-3 xl:col-span-2">
            <h2 id="files-title" className="text-md font-semibold">
              {t("files", { count: state.files.length })}
            </h2>
            <ul className="flex flex-col rounded-lg border border-line" onKeyDown={onListKey}>
              {state.files.map((entry) => (
                <FileRow
                  key={entry.id}
                  entry={entry}
                  insurers={insurers}
                  focused={entry.id === state.focusedId}
                  onFocus={() => dispatch({ type: "focus", id: entry.id })}
                  onRemove={() => {
                    parser.current?.release(entry.id);
                    dispatch({ type: "remove", id: entry.id });
                  }}
                  onChooseInsurer={(insurerId) => {
                    const spec = entry.parsed?.statement.spec;
                    if (spec !== null && spec !== undefined) {
                      void remap(entry.id, { templateId: entry.parsed?.statement.templateId ?? null, insurerId, spec }, null);
                    }
                  }}
                  onChangeEncoding={(encoding) => void remap(entry.id, currentMapping(entry), encoding)}
                  onMap={() => setMapping(entry.id)}
                  onRetry={() => {
                    // A failed import is closed on the server; the retry is a new import with a new key.
                    const idempotencyKey = crypto.randomUUID();
                    dispatch({ type: "retry", id: entry.id, idempotencyKey });
                    void upload({ ...entry, idempotencyKey }).then((wait) => wait());
                  }}
                />
              ))}
            </ul>
            {totals.files === 0 && doneFiles.length > 0 ? null : (
              <p className="text-sm text-fg-muted tabular-nums">
                {t("totals", { rows: t("rows", { count: totals.rows }), amount: formatMoneyMinor(totals.amountMinor, locale) })}
              </p>
            )}
            <StatementDropZone onFiles={readFiles} onIntent={warmParser} compact isDisabled={busy} />
          </section>

          <section aria-labelledby="preview-title" className="flex min-w-0 flex-col gap-3 xl:col-span-3">
            {focused === null ? (
              <p className="text-sm text-fg-muted">{t("previewEmpty")}</p>
            ) : (
              <>
                <h2 id="preview-title" className="truncate text-md font-semibold">
                  {t("previewTitle", { name: focused.name })}
                </h2>
                <FocusedFacts entry={focused} templates={templates} />
                {focused.parsed?.statement.status === "ready" ? (
                  <PreviewTable statement={focused.parsed.statement} label={t("previewTitle", { name: focused.name })} />
                ) : (
                  <p className="text-sm text-fg-muted">{t("previewNeedsMapping")}</p>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {mappingEntry?.parsed == null ? null : (
        <MapperDialog
          fileName={mappingEntry.name}
          statement={mappingEntry.parsed.statement}
          insurers={insurers}
          isOpen
          onOpenChange={(open) => !open && setMapping(null)}
          preview={async (chosen) => {
            const client = parser.current;
            return client === null ? { ok: false, code: "internal" } : client.remap(mappingEntry.id, chosen, null);
          }}
          save={(insurerId, name, spec) => saveMapping(mappingEntry, insurerId, name, spec)}
          {...(aiSuggestions ? { suggestFor: { orgId } } : {})}
        />
      )}
    </div>
  );
}

/** Sheet, header rows, template, parse time and counts of the focused file (04-screens §4 right pane). */
function FocusedFacts({ entry, templates }: { entry: FileEntry; templates: TemplateCandidate[] }) {
  const t = useTranslations("Import");
  const locale = useLocale();
  const statement = entry.parsed?.statement;
  if (statement === undefined) {
    return null;
  }
  const template = templates.find((item) => item.templateId === statement.templateId);
  const header =
    statement.header === null
      ? "—"
      : statement.header.rows === 1
        ? t("headerOne", { row: statement.header.row })
        : t("headerTwo", { first: statement.header.row, last: statement.header.row + 1 });
  const phase = entry.phase;
  const uploaded = phase.kind === "matching" || phase.kind === "done";
  const matched = phase.kind === "done" && phase.summary !== null;
  const steps = [
    { label: t("steps.parsed"), done: true },
    { label: t("steps.uploaded"), done: uploaded },
    {
      label:
        phase.kind === "matching" && phase.progress !== null
          ? t("state.matching", { step: phase.progress.step, of: phase.progress.of })
          : phase.kind === "done" && phase.summary === null
            ? `${t("steps.matching")} · ${t("stepMatchingLater")}`
            : t("steps.matching"),
      done: matched,
    },
    { label: t("steps.done"), done: matched },
  ];
  return (
    <div className="flex flex-col gap-2 text-sm text-fg-muted">
      <p>
        {t("previewFacts", {
          sheet: statement.sheetNames.join(", "),
          header,
          source: template === undefined ? t("noTemplate") : t("templateSource", { name: template.name, version: template.version }),
        })}
        {entry.parseMs === null ? null : ` · ${t("parsedIn", { seconds: (entry.parseMs / 1000).toLocaleString(locale === "cs" ? "cs-CZ" : "en-GB", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) })}`}
      </p>
      {statement.status === "ready" ? (
        <>
          <ol className="flex flex-wrap gap-x-4 gap-y-1">
            {steps.map((step) => (
              <li key={step.label} className={step.done ? "text-success-text" : ""}>
                {step.done ? "✓ " : ""}
                {step.label}
              </li>
            ))}
          </ol>
          <p className="tabular-nums">
            {t("counts", { rows: t("rows", { count: statement.rowCount }), skipped: statement.errorCount, amount: formatMoneyMinor(statement.amountTotalMinor, locale) })}
          </p>
        </>
      ) : null}
    </div>
  );
}

/**
 * The success summary (04-screens §4): lines, matched share, exceptions and
 * inbox groups over every imported file, then one row per file with its own
 * numbers and a link to its summary. Files still matching in the background
 * are listed without numbers.
 */
function ImportSummary({ files, insurers, libraryHref, importsHref, inboxHref }: { files: FileEntry[]; insurers: InsurerHint[]; libraryHref: string; importsHref: string; inboxHref: string }) {
  const t = useTranslations("Import");
  const locale = useLocale();
  const percent = new Intl.NumberFormat(locale === "cs" ? "cs-CZ" : "en-GB", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const done = files.flatMap((entry) => (entry.phase.kind === "done" ? [{ entry, phase: entry.phase }] : []));
  const summaries = done.flatMap(({ phase }) => (phase.summary === null ? [] : [phase.summary]));
  const total: MatchSummary | null = summaries.length === 0 ? null : combineSummaries(summaries);
  // Canvas surface with a hairline; the colour is on the check only (01 §5, M9 review M3).
  return (
    <section aria-labelledby="import-summary-title" className="flex flex-col gap-3 rounded-lg border border-line bg-canvas p-4">
      <h2 id="import-summary-title" className="flex items-start gap-2 text-md font-semibold tabular-nums">
        <Check size={20} {...ICON} className="shrink-0 text-success-text" />
        {total === null
          ? t("summaryPending", { rows: t("rows", { count: done.reduce((sum, item) => sum + item.phase.rowCount, 0) }) })
          : t("summaryMatched", {
              rows: t("rows", { count: total.totalLines }),
              matched: percent.format(matchedShare(total)),
              exceptions: t("exceptions", { count: total.exceptionCount }),
              groups: total.groupKeys.length,
            })}
      </h2>
      <div className="flex flex-wrap gap-2">
        {total === null || total.exceptionCount > 0 ? (
          <Link href={inboxHref} className={buttonClasses("primary")}>
            {t("openExceptions")}
          </Link>
        ) : null}
        <Link href={libraryHref} className={buttonClasses("secondary")}>
          {t("openLibrary")}
        </Link>
      </div>
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("summaryTable")}</caption>
          <thead className="text-left text-fg-muted">
            <tr>
              <th scope="col" className="py-1 font-medium">{t("summaryFile")}</th>
              <th scope="col" className="py-1 text-right font-medium">{t("summaryMatchedShare")}</th>
              <th scope="col" className="py-1 text-right font-medium">{t("summaryExceptions")}</th>
            </tr>
          </thead>
          <tbody>
            {done.map(({ entry, phase }) => {
              const code = insurers.find((item) => item.id === entry.parsed?.statement.insurerId)?.shortCode ?? "";
              return (
                <tr key={entry.id} className="border-t border-line">
                  <td className="py-1">
                    <Link href={`${importsHref}/${phase.importId}`} className="text-fg underline-offset-2 hover:underline">
                      <span className="mr-2 font-mono text-xs text-fg-muted">{code}</span>
                      {entry.name}
                    </Link>
                  </td>
                  <td className="py-1 text-right tabular-nums">{phase.summary === null ? t("stepMatchingLater") : percent.format(matchedShare(phase.summary))}</td>
                  <td className="py-1 text-right tabular-nums">{phase.summary === null ? "—" : phase.summary.exceptionCount}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
