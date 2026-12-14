"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { Button, Input, Label, TextField } from "react-aria-components";

import type { Confidence, ModelSuggestion } from "@/features/ai/schemas";
import type { ChosenMapping, InsurerHint, ParsedStatement } from "@/features/imports/parser";
import {
  DATE_FORMATS,
  DEFAULT_SKIP_PREFIXES,
  LINE_KINDS,
  type LineKind,
  MAPPED_FIELDS,
  type MappedField,
  type MappingSpec,
  mappingSpecSchema,
  REQUIRED_FIELDS,
} from "@/features/imports/schemas";
import { AppDialog } from "@/shared/ui/dialog";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";

import { ConfidenceBadge, MappingSuggestion } from "./mapping-suggestion";
import type { ParsedFile, ParserReply } from "./parser-client";

const NONE = "none";
const ALL_SHEETS = "*all*";
const SAMPLE_DATA_ROWS = 5;
const MAX_HEADER_ROW = 30;
const PREVIEW_DEBOUNCE_MS = 150;

type KindSource = MappingSpec["kind"]["source"];

interface MapperDialogProps {
  fileName: string;
  statement: ParsedStatement;
  insurers: InsurerHint[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** Re-reads the file in the worker with a draft mapping (< 100 ms for typical files). */
  preview: (mapping: ChosenMapping) => Promise<ParserReply<ParsedFile>>;
  /** Saves the spec as a template and applies it to the file; false when saving failed. */
  save: (insurerId: string, name: string, spec: MappingSpec) => Promise<boolean>;
  /** Set when the mapping suggestion is enabled (ADR 0012); the button asks for this organisation. */
  suggestFor?: { orgId: string };
}

/** Labels of the header at `row` (1-based) in sampled text rows; a two-row header reads `group / label`. */
export function sampleLabels(rows: readonly (readonly string[])[], row: number, headerRows: 1 | 2): string[] {
  const top = rows[row - 1] ?? [];
  if (headerRows === 1) {
    return [...top];
  }
  const bottom = rows[row] ?? [];
  let group = "";
  return Array.from({ length: Math.max(top.length, bottom.length) }, (_, c) => {
    // Merged group labels sit in their first column only; carry them across the sub-labels.
    const own = top[c] ?? "";
    const label = bottom[c] ?? "";
    group = own !== "" ? own : label !== "" ? group : "";
    if (group === "" || label === "" || group === label) {
      return group === "" ? label : group;
    }
    return `${group} / ${label}`;
  });
}

function initialAssignments(spec: MappingSpec | null): Record<string, MappedField> {
  const assignments: Record<string, MappedField> = {};
  for (const [field, label] of Object.entries(spec?.columns ?? {}) as [MappedField, string][]) {
    assignments[label] = field;
  }
  return assignments;
}

/**
 * The column mapper for an unseen layout (04-screens §4.1, US-12): insurer,
 * sheet, header row(s), a field per column, number, date and clawback rules.
 * Every change re-reads the file in the worker and shows the result; the
 * mapping is saved as a template for the insurer.
 */
export function MapperDialog({ fileName, statement, insurers, isOpen, onOpenChange, preview, save, suggestFor }: MapperDialogProps) {
  const t = useTranslations("Import");
  const tc = useTranslations("Common");
  const suggestion = statement.spec;
  const [insurerId, setInsurerId] = useState(statement.insurerId ?? NONE);
  const [sheet, setSheet] = useState(suggestion?.sheets.mode === "all" ? ALL_SHEETS : suggestion?.sheets.mode === "named" ? suggestion.sheets.name : (statement.sheetNames[0] ?? ""));
  const [headerRowText, setHeaderRowText] = useState(String(statement.header?.row ?? 1));
  // Rows 1–30 are sampled for the mapper; 0 marks an invalid entry and blocks the preview.
  const headerRow = /^\d{1,2}$/.test(headerRowText) && Number(headerRowText) >= 1 && Number(headerRowText) <= MAX_HEADER_ROW ? Number(headerRowText) : 0;
  const [headerRows, setHeaderRows] = useState<1 | 2>(statement.header?.rows ?? 1);
  const [assignments, setAssignments] = useState(() => initialAssignments(suggestion));
  const [decimal, setDecimal] = useState<"," | ".">(suggestion?.decimal ?? ",");
  const [dates, setDates] = useState<MappingSpec["dates"]>(suggestion?.dates ?? "d.m.yyyy");
  const [kindSource, setKindSource] = useState<KindSource>(suggestion?.kind.source ?? "sign");
  const [kindCodes, setKindCodes] = useState<Record<string, LineKind>>(suggestion?.kind.source === "column" ? suggestion.kind.codes : {});
  const [flagYes, setFlagYes] = useState(suggestion?.kind.source === "flag" ? suggestion.kind.yes.join(",") : "A");
  const [name, setName] = useState(() => `${fileName.replace(/\.[^.]+$/, "")}`.slice(0, 80));
  const [check, setCheck] = useState<{ state: "idle" | "checking" } | { state: "done"; reply: ParserReply<ParsedFile> }>({ state: "idle" });
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  /** Confidence per header label after a suggestion; a column the user changes loses its badge. */
  const [confidences, setConfidences] = useState<Record<string, Confidence>>({});

  const sample = statement.samples.find((item) => item.sheet === (sheet === ALL_SHEETS ? statement.sheetNames[0] : sheet)) ?? statement.samples[0];
  const rows = useMemo(() => sample?.rows ?? [], [sample]);
  const labels = useMemo(() => sampleLabels(rows, headerRow, headerRows), [rows, headerRow, headerRows]);
  const dataRows = rows.slice(headerRow - 1 + headerRows, headerRow - 1 + headerRows + SAMPLE_DATA_ROWS);
  const kindColumn = labels.findIndex((label) => assignments[label] === "kind");
  const kindValues = useMemo(
    () => [...new Set(rows.slice(headerRow - 1 + headerRows).map((row) => (kindColumn === -1 ? "" : (row[kindColumn] ?? "").trim())).filter((value) => value !== ""))].slice(0, 20),
    [rows, headerRow, headerRows, kindColumn],
  );

  const spec: MappingSpec = {
    version: 1,
    sheets: sheet === ALL_SHEETS ? { mode: "all" } : sheet === statement.sheetNames[0] ? { mode: "first" } : { mode: "named", name: sheet },
    headerRow,
    headerRows,
    ...(statement.fileKind === "csv" && statement.encoding !== null
      ? { csv: { delimiter: statement.delimiter === "," || statement.delimiter === "\t" ? statement.delimiter : ";", encoding: statement.encoding } }
      : {}),
    columns: Object.fromEntries(labels.flatMap((label) => (assignments[label] === undefined || label === "" ? [] : [[assignments[label], label]]))),
    decimal,
    dates,
    kind:
      kindSource === "column"
        ? { source: "column", codes: Object.fromEntries(kindValues.map((code) => [code, kindCodes[code] ?? "renewal"])) }
        : kindSource === "flag"
          ? { source: "flag", yes: flagYes.split(",").map((value) => value.trim()).filter((value) => value !== "").slice(0, 5) }
          : { source: "sign" },
    skipPrefixes: suggestion?.skipPrefixes ?? DEFAULT_SKIP_PREFIXES,
  };
  const valid = mappingSpecSchema.safeParse(spec);
  const missing = REQUIRED_FIELDS.filter((field) => spec.columns[field] === undefined);
  const specKey = JSON.stringify(spec);
  const canCheck = valid.success && insurerId !== NONE;
  const stillMissing = [...(insurerId === NONE ? [t("mapper.insurer").toLowerCase()] : []), ...missing.map((field) => t(`fields.${field}`).toLowerCase())];

  useEffect(() => {
    if (!isOpen || !canCheck) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      setCheck({ state: "checking" });
      void preview({ templateId: null, insurerId, spec: JSON.parse(specKey) as MappingSpec }).then((reply) => {
        if (current) {
          setCheck({ state: "done", reply });
        }
      });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [isOpen, canCheck, insurerId, specKey, preview]);

  const applySuggestion = (suggestion: ModelSuggestion) => {
    const next: Record<string, MappedField> = {};
    const badges: Record<string, Confidence> = {};
    for (const column of suggestion.columns) {
      const label = labels[column.index];
      if (label !== undefined && label !== "") {
        next[label] = column.field;
        badges[label] = column.confidence;
      }
    }
    setAssignments(next);
    setConfidences(badges);
    if (suggestion.decimal !== null) {
      setDecimal(suggestion.decimal);
    }
    if (suggestion.dates !== null) {
      setDates(suggestion.dates);
    }
    if (suggestion.kindSource !== null) {
      setKindSource(suggestion.kindSource);
    }
  };

  const assign = (label: string, field: string) => {
    setConfidences((previous) => Object.fromEntries(Object.entries(previous).filter(([other]) => other !== label)));
    setAssignments((previous) => {
      const next = { ...previous };
      // One column per field: picking a field moves it here.
      for (const [other, assigned] of Object.entries(next)) {
        if (assigned === field) {
          delete next[other];
        }
      }
      if (field === NONE) {
        delete next[label];
      } else {
        next[label] = field as MappedField;
      }
      return next;
    });
  };

  const onSave = async () => {
    if (!valid.success || insurerId === NONE) {
      return;
    }
    setSaving(true);
    setSaveFailed(false);
    const saved = await save(insurerId, name.trim(), valid.data);
    setSaving(false);
    if (saved) {
      onOpenChange(false);
    } else {
      setSaveFailed(true);
    }
  };

  const fieldOptions = [{ id: NONE, label: t("mapper.unused") }, ...MAPPED_FIELDS.map((field) => ({ id: field, label: t(`fields.${field}`) }))];
  const kindOptions = LINE_KINDS.filter((kind) => kind !== "unknown").map((kind) => ({ id: kind, label: t(`kinds.${kind}`) }));
  const checkLine = (() => {
    if (check.state === "checking") {
      return t("mapper.checking");
    }
    if (check.state !== "done") {
      return null;
    }
    if (!check.reply.ok) {
      return t(`failure.${check.reply.code}`, { size: "" });
    }
    const { rowCount, errorCount, errors } = check.reply.value.statement;
    const first = errors[0];
    const line = t("mapper.previewLine", { rows: t("rows", { count: rowCount }), errors: errorCount });
    return first === undefined ? line : `${line}: ${t("rowError", { row: first.sourceRow, message: t(`rowErrors.${first.code}`, { value: first.value }) })}`;
  })();

  return (
    <AppDialog title={t("mapper.title", { name: fileName })} closeLabel={tc("close")} isOpen={isOpen} onOpenChange={onOpenChange} size="lg" anchor="top" phone="full">
      <div className="flex flex-col gap-4">
        {suggestFor === undefined ? null : (
          <MappingSuggestion orgId={suggestFor.orgId} headers={labels} rows={headerRow === 0 ? [] : rows.slice(headerRow - 1 + headerRows)} onSuggested={applySuggestion} />
        )}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <SelectField
            label={t("mapper.insurer")}
            options={[{ id: NONE, label: t("chooseInsurer") }, ...insurers.map((insurer) => ({ id: insurer.id, label: `${insurer.shortCode} ${insurer.name}` }))]}
            selectedKey={insurerId}
            onSelectionChange={setInsurerId}
            autoFocus
          />
          <SelectField
            label={t("mapper.sheet")}
            options={[...statement.sheetNames.map((name) => ({ id: name, label: name })), ...(statement.sheetNames.length > 1 ? [{ id: ALL_SHEETS, label: t("mapper.allSheets") }] : [])]}
            selectedKey={sheet}
            onSelectionChange={setSheet}
          />
          <TextField value={headerRowText} onChange={setHeaderRowText} inputMode="numeric" maxLength={2} isInvalid={headerRow === 0} className="flex flex-col gap-1">
            <Label className={LABEL_CLASSES}>{t("mapper.headerRow")}</Label>
            <Input className={INPUT_CLASSES} />
          </TextField>
          <SelectField
            label={t("mapper.headerRows")}
            options={[
              { id: "1", label: "1" },
              { id: "2", label: "2" },
            ]}
            selectedKey={String(headerRows)}
            onSelectionChange={(key) => setHeaderRows(key === "2" ? 2 : 1)}
          />
        </div>

        <div className="overflow-x-auto rounded-md border border-line">
          <table className="border-collapse text-sm">
            <thead>
              <tr className="bg-sunken">
                {labels.map((label, index) => (
                  <th key={`${index}-${label}`} scope="col" className="min-w-40 border-r border-line p-2 text-left align-top font-medium last:border-r-0">
                    <SelectField
                      ariaLabel={t("mapper.column", { label: label === "" ? String(index + 1) : label })}
                      options={fieldOptions}
                      selectedKey={assignments[label] ?? NONE}
                      onSelectionChange={(field) => assign(label, field)}
                      isDisabled={label === ""}
                      size="sm"
                    />
                    {confidences[label] === undefined ? null : <ConfidenceBadge confidence={confidences[label]} />}
                    <span className="mt-1 block truncate font-mono text-xs text-fg-subtle">{label === "" ? "—" : label}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataRows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-t border-line">
                  {labels.map((_, column) => (
                    <td key={column} className="max-w-48 truncate border-r border-line px-2 py-1 font-mono text-xs last:border-r-0">
                      {row[column] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <SelectField
            label={t("mapper.decimal")}
            options={[
              { id: ",", label: t("mapper.decimalComma") },
              { id: ".", label: t("mapper.decimalDot") },
            ]}
            selectedKey={decimal}
            onSelectionChange={(key) => setDecimal(key === "." ? "." : ",")}
          />
          <SelectField
            label={t("mapper.dates")}
            options={DATE_FORMATS.map((format) => ({ id: format, label: format.toUpperCase().replaceAll("Y", "R") }))}
            selectedKey={dates}
            onSelectionChange={(key) => setDates(DATE_FORMATS.find((format) => format === key) ?? "d.m.yyyy")}
          />
          <SelectField
            label={t("mapper.kindRule")}
            options={[
              { id: "sign", label: t("mapper.kindSign") },
              { id: "column", label: t("mapper.kindColumn") },
              { id: "flag", label: t("mapper.kindFlag") },
            ]}
            selectedKey={kindSource}
            onSelectionChange={(key) => setKindSource(key === "column" || key === "flag" ? key : "sign")}
          />
        </div>

        {kindSource === "column" && kindValues.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {kindValues.map((code) => (
              <SelectField
                key={code}
                label={t("mapper.kindCode", { code })}
                options={kindOptions}
                selectedKey={kindCodes[code] ?? "renewal"}
                onSelectionChange={(kind) => setKindCodes((previous) => ({ ...previous, [code]: LINE_KINDS.find((item) => item === kind) ?? "renewal" }))}
                size="sm"
              />
            ))}
          </div>
        ) : null}
        {kindSource === "flag" ? (
          <TextField value={flagYes} onChange={setFlagYes} className="flex max-w-xs flex-col gap-1">
            <Label className={LABEL_CLASSES}>{t("mapper.flagYes")}</Label>
            <Input className={INPUT_CLASSES} />
          </TextField>
        ) : null}

        <div aria-live="polite" className="flex flex-col gap-1 text-sm">
          {/* What is left is a neutral checklist, not an error before any input (03 §2, M9 review m12). */}
          {stillMissing.length > 0 ? <p className="text-fg-muted">{t("mapper.stillMissing", { items: stillMissing.join(", ") })}</p> : null}
          <p className="text-fg-muted" data-testid="mapper-preview">
            {checkLine ?? t("mapper.previewPending")}
          </p>
          {saveFailed ? <p className={FIELD_ERROR_CLASSES}>{t("mapper.saveFailed")}</p> : null}
        </div>

        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <TextField value={name} onChange={setName} maxLength={80} className="flex w-full max-w-sm flex-col gap-1">
            <Label className={LABEL_CLASSES}>{t("mapper.templateName")}</Label>
            <Input className={INPUT_CLASSES} />
          </TextField>
          <div className="flex justify-end gap-2">
            <Button className={buttonClasses("secondary")} onPress={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button
              className={buttonClasses("primary")}
              isDisabled={!canCheck || name.trim() === "" || saving || (check.state === "done" && !check.reply.ok)}
              onPress={() => void onSave()}
              aria-busy={saving}
            >
              {saving ? t("mapper.saving") : t("mapper.save")}
            </Button>
          </div>
        </div>
      </div>
    </AppDialog>
  );
}
