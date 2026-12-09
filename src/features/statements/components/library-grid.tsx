"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button, Dialog, DialogTrigger, Heading, Popover } from "react-aria-components";

import { formatDate, formatFileSize, formatMonth, formatMonthShort } from "@/shared/format";
import { POPOVER } from "@/shared/ui/menu";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses } from "@/shared/ui/styles";

import type { LibraryDto, LibraryFileDto, LibraryInsurerDto } from "../server/library";
import { CELL_GLYPH, type CellKind, cellState } from "./cell-state";
import { DiscardFile } from "./discard-file";

const TONE: Readonly<Record<CellKind, string>> = {
  not_expected: "text-fg-subtle",
  missing: "text-fg-subtle",
  overdue: "text-warning-text",
  waiting: "text-fg-muted",
  uploading: "text-fg-muted",
  imported: "text-accent-text",
  received: "text-success-text",
  failed: "text-danger-text",
};

const STATE_KEY = {
  not_expected: "notExpected",
  missing: "missing",
  overdue: "overdue",
  waiting: "waiting",
  uploading: "uploading",
  imported: "imported",
  received: "received",
  failed: "failed",
} as const satisfies Record<CellKind, string>;

interface LibraryGridProps {
  orgId: string;
  library: LibraryDto;
  /** Server time of the render, so the overdue state does not change on hydration. */
  nowIso: string;
  discard: (input: { orgId: string; fileId: string }) => Promise<{ ok: boolean; code?: string }>;
}

function FileDetails({ orgId, file, discard }: { orgId: string; file: LibraryFileDto; discard: LibraryGridProps["discard"] }) {
  const t = useTranslations("Statements");
  const locale = useLocale();
  const uploadedAt = formatDate(new Date(file.uploadedAt), locale);
  return (
    <div className="flex flex-col gap-1 border-b border-line py-2 last:border-b-0">
      <p className="text-base break-all text-fg">{file.name}</p>
      <p className="text-sm text-fg-muted">
        {formatFileSize(file.sizeBytes, locale)}
        {file.latestImport === null ? null : ` · ${t("rows", { count: file.latestImport.rowCount })}`}
        {file.latestImport?.status === "ready" && file.latestImport.rowCount > 0
          ? ` · ${t("matchedShare", { share: file.latestImport.matchedCount / file.latestImport.rowCount })}`
          : null}
        {file.isSample ? ` · ${t("sample")}` : null}
      </p>
      <p className="text-sm text-fg-muted">{file.uploadedBy === null ? t("uploadedAt", { date: uploadedAt }) : t("uploadedBy", { name: file.uploadedBy, date: uploadedAt })}</p>
      <div className="flex flex-wrap gap-2 pt-1">
        {file.status === "stored" ? (
          <a href={`/api/files/${file.fileId}?orgId=${encodeURIComponent(orgId)}`} className={buttonClasses("secondary", "sm")} download>
            {t("download")}
          </a>
        ) : null}
        {file.latestImport === null || file.latestImport.status === "discarded" ? null : (
          <a href={`/app/${orgId}/statements/imports/${file.latestImport.importId}`} className={buttonClasses("secondary", "sm")}>
            {t("openImport")}
          </a>
        )}
        <DiscardFile orgId={orgId} file={file} discard={discard} />
      </div>
    </div>
  );
}

function Cell({ orgId, insurer, month, library, now, discard, wide, focusable, position, onFocusCell }: {
  orgId: string;
  insurer: LibraryInsurerDto;
  month: string;
  library: LibraryDto;
  now: Date;
  discard: LibraryGridProps["discard"];
  wide: boolean;
  focusable: boolean;
  position: { row: number; col: number };
  onFocusCell: () => void;
}) {
  const t = useTranslations("Statements");
  const locale = useLocale();
  const state = cellState(insurer, month, library.files, now);
  const label = t(`states.${STATE_KEY[state.kind]}`);
  const content = (
    <span className={`flex items-center justify-center gap-1 ${TONE[state.kind]}`}>
      <span aria-hidden>{CELL_GLYPH[state.kind]}</span>
      {state.files.length > 1 ? <sup aria-hidden>{state.files.length}</sup> : null}
      {wide ? <span className="text-sm">{label}</span> : null}
    </span>
  );
  const common = {
    "data-row": position.row,
    "data-col": position.col,
    tabIndex: focusable ? 0 : -1,
    onFocus: onFocusCell,
    "aria-label": t("cellLabel", { insurer: insurer.name, month: formatMonth(month, locale), state: label }),
  };
  if (state.files.length === 0) {
    return (
      <span role="img" {...common} className="flex h-8 items-center justify-center rounded-sm">
        {content}
      </span>
    );
  }
  return (
    <DialogTrigger>
      <Button {...common} className="flex h-8 w-full items-center justify-center rounded-sm hover:bg-hover data-hovered:bg-hover">
        {content}
      </Button>
      <Popover placement="bottom" offset={4} className={`${POPOVER} max-w-80 p-3`}>
        <Dialog className="outline-none">
          <Heading slot="title" className="text-sm font-semibold text-fg">
            {insurer.shortCode} · {formatMonth(month, locale)}
          </Heading>
          {state.files.map((file) => (
            <FileDetails key={file.fileId} orgId={orgId} file={file} discard={discard} />
          ))}
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

/**
 * The statement library (04-screens §3, US-10): insurers × the last six
 * months, the open month wider with its state in words. Arrow keys move
 * between cells (one tab stop for the grid); Enter opens a cell's files.
 * Phones get one month at a time as a list.
 */
export function LibraryGrid({ orgId, library, nowIso, discard }: LibraryGridProps) {
  const t = useTranslations("Statements");
  const locale = useLocale();
  const now = new Date(nowIso);
  const lastMonth = library.months.at(-1) ?? "";
  const [active, setActive] = useState({ row: 0, col: library.months.length - 1 });
  const [phoneMonth, setPhoneMonth] = useState(lastMonth);

  const onKeyDown = (event: React.KeyboardEvent<HTMLTableElement>) => {
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const move = moves[event.key];
    if (move === undefined) {
      return;
    }
    const row = Math.min(Math.max(active.row + move[0], 0), library.insurers.length - 1);
    const col = Math.min(Math.max(active.col + move[1], 0), library.months.length - 1);
    const target = event.currentTarget.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`);
    if (target !== null) {
      event.preventDefault();
      setActive({ row, col });
      target.focus();
    }
  };

  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm" onKeyDown={onKeyDown}>
          <thead>
            <tr className="border-b border-line-strong text-xs text-fg-subtle">
              <th scope="col" className="sticky left-0 bg-canvas py-2 pr-4 text-left font-medium">
                {t("colInsurer")}
              </th>
              <th scope="col" className="w-12 py-2 pr-2 text-right font-medium">
                {t("colDay")}
              </th>
              {library.months.map((month, index) => (
                <th key={month} scope="col" className={`py-2 text-center font-medium ${index === library.months.length - 1 ? "w-40" : "w-20"} ${index < library.months.length - 3 ? "hidden xl:table-cell" : ""}`}>
                  {formatMonthShort(month, locale)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {library.insurers.map((insurer, row) => (
              <tr key={insurer.id} className="h-8 border-b border-line">
                <th scope="row" className="sticky left-0 bg-canvas py-1 pr-4 text-left font-normal whitespace-nowrap">
                  <span className="mr-2 font-mono text-xs text-fg-muted">{insurer.shortCode}</span>
                  <span className="text-fg">{insurer.name}</span>
                </th>
                <td className="pr-2 text-right text-fg-muted tabular-nums">{insurer.statementDay}.</td>
                {library.months.map((month, col) => (
                  <td key={month} className={`px-1 ${col < library.months.length - 3 ? "hidden xl:table-cell" : ""}`}>
                    <Cell
                      orgId={orgId}
                      insurer={insurer}
                      month={month}
                      library={library}
                      now={now}
                      discard={discard}
                      wide={col === library.months.length - 1}
                      focusable={active.row === row && active.col === col}
                      position={{ row, col }}
                      onFocusCell={() => setActive({ row, col })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-3 md:hidden">
        <SelectField
          label={t("monthSwitch")}
          options={library.months.toReversed().map((month) => ({ id: month, label: formatMonth(month, locale) }))}
          selectedKey={phoneMonth}
          onSelectionChange={setPhoneMonth}
        />
        <ul className="flex flex-col">
          {library.insurers.map((insurer) => {
            const state = cellState(insurer, phoneMonth, library.files, now);
            const file = state.files[0];
            return (
              <li key={insurer.id} className="flex flex-col gap-0.5 border-b border-line py-2">
                <span className="text-base text-fg">
                  <span className="mr-2 font-mono text-xs text-fg-muted">{insurer.shortCode}</span>
                  {insurer.name}
                </span>
                <span className={`text-sm ${TONE[state.kind]}`}>
                  {CELL_GLYPH[state.kind]} {t(`states.${STATE_KEY[state.kind]}`)}
                  {file === undefined ? null : ` · ${file.name}`}
                  {file?.latestImport == null ? null : ` · ${t("rows", { count: file.latestImport.rowCount })}`}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <p className="text-xs text-fg-subtle">
        <span className="font-medium">{t("legend")}: </span>
        {t("legendLine")}
      </p>
    </>
  );
}
