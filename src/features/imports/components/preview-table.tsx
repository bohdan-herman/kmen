"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Switch } from "react-aria-components";

import type { ParsedStatement } from "@/features/imports/parser";
import { MAPPED_FIELDS, PREVIEW_ROWS } from "@/features/imports/schemas";

import { previewCell } from "./preview-cell";

/** Fields shown in the preview, in reading order; only the ones the file maps. */
const PREVIEW_FIELDS = MAPPED_FIELDS.filter((field) => field !== "clawbackFlag");

/**
 * The first 50 rows of a parsed file (04-screens §4): the field each column
 * maps to, the file's own header underneath when it differs, error rows
 * tinted and explained in place, values as parsed with the raw cell beneath.
 */
export function PreviewTable({ statement, label }: { statement: ParsedStatement; label: string }) {
  const t = useTranslations("Import");
  const locale = useLocale();
  const [onlyErrors, setOnlyErrors] = useState(false);
  const columns = statement.spec?.columns ?? {};
  const fields = PREVIEW_FIELDS.filter((field) => columns[field] !== undefined);
  const rows = onlyErrors ? statement.preview.filter((row) => row.error !== null) : statement.preview;

  return (
    <div className="flex flex-col gap-2">
      {statement.errorCount > 0 ? (
        <Switch isSelected={onlyErrors} onChange={setOnlyErrors} className="group flex items-center gap-2 self-start text-sm text-fg">
          <span className="flex h-5 w-9 items-center rounded-full bg-fill p-0.5 transition-colors duration-(--k-dur-1) group-data-selected:bg-accent">
            <span className="size-4 rounded-full bg-raised shadow-bar transition-transform duration-(--k-dur-1) group-data-selected:translate-x-4" />
          </span>
          {t("onlyErrors")}
        </Switch>
      ) : null}
      {/* Wider than a phone: a focusable, named region so the keyboard can scroll it (WCAG 2.1.1). */}
      <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-md border border-line">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-sunken text-left text-xs text-fg-subtle">
              <th scope="col" className="w-14 px-2 py-1.5 text-right font-medium">
                {t("rowNumber")}
              </th>
              {fields.map((field) => {
                const own = columns[field] ?? "";
                return (
                  <th key={field} scope="col" className={`px-2 py-1.5 font-medium ${field === "amount" || field === "premiumBase" ? "text-right" : ""}`}>
                    <span className="block text-fg-muted">{t(`fields.${field}`)}</span>
                    {own.toLowerCase() === t(`fields.${field}`).toLowerCase() ? null : <span className="block font-mono font-normal">{own}</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const error = row.error;
              return (
                <tr key={`${row.sheet}-${row.sourceRow}`} className={`border-t border-line align-top ${error === null ? "" : "bg-danger-subtle"}`}>
                  <td className="px-2 py-1 text-right font-mono text-xs text-fg-subtle tabular-nums">{row.sourceRow}</td>
                  {fields.map((field) => {
                    const cell = previewCell(row, field, locale, (kind) => t(`kinds.${kind}`));
                    const bad = error?.field === field;
                    return (
                      <td
                        key={field}
                        title={row.cells[field] === undefined || row.cells[field] === "" ? undefined : row.cells[field]}
                        className={`max-w-56 px-2 py-1 ${field === "amount" || field === "premiumBase" ? "text-right tabular-nums" : ""} ${field === "policyNumber" ? "font-mono" : ""} ${bad ? "text-danger-text" : ""}`}
                      >
                        <span className="block truncate">{cell.value}</span>
                        {cell.raw === null ? null : <span className="block truncate font-mono text-xs text-fg-muted">{cell.raw}</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col gap-0.5 text-sm">
        {statement.preview
          .filter((row) => row.error !== null)
          .map((row) =>
            row.error === null ? null : (
              <li key={`e-${row.sheet}-${row.sourceRow}`} className="text-danger-text">
                {t("rowError", { row: row.sourceRow, message: t(`rowErrors.${row.error.code}`, { value: row.error.value }) })}
              </li>
            ),
          )}
        {statement.preview.some((row) => row.formula) ? <li className="text-fg-muted">{t("formulaNote")}</li> : null}
      </ul>
      {statement.rowCount + statement.errorCount > PREVIEW_ROWS ? <p className="text-xs text-fg-subtle">{t("previewLimit", { count: PREVIEW_ROWS })}</p> : null}
    </div>
  );
}
