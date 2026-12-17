import {
  type LineKind,
  labelKey,
  MAPPED_FIELDS,
  type MappedField,
  type MappingSpec,
  MAX_CLIENT_NAME,
  MAX_POLICY_NUMBER,
  MAX_PRODUCT,
  MAX_RAW_CHARS,
  MAX_REPORTED_ERRORS,
  MAX_VEHICLE_REF,
  type NormalisedRow,
  PREVIEW_ROWS,
} from "@/features/imports/schemas";
import { canonicalKey } from "@/shared/policy-key";

import { headerLabels } from "./header";
import { type CellValue, FORMULA_COLUMNS, type PreviewRow, type RowError, type RowErrorCode, type SheetData } from "./types";
import { cellText, isEmptyCell, parseAmount, parseDate, parseMonths, parsePeriod } from "./values";

export interface MappedRows {
  rows: NormalisedRow[];
  errors: RowError[];
  errorCount: number;
  amountTotalMinor: number;
  preview: PreviewRow[];
  formulaCells: number;
  /** First sheet's header labels. */
  labels: string[];
}

export type MapFailure = "header_mismatch" | "too_many_rows";

/** Longest text of one raw cell kept for the source-row panel. */
const RAW_VALUE_CHARS = 200;
/** Longest offending value shown next to a row error. */
const ERROR_VALUE_CHARS = 60;

type Columns = Partial<Record<MappedField, number>>;

function columnIndexes(labels: readonly string[], spec: MappingSpec): Columns | null {
  const byKey = new Map<string, number>();
  labels.forEach((label, index) => {
    const key = labelKey(label);
    if (key !== "" && !byKey.has(key)) {
      byKey.set(key, index);
    }
  });
  const columns: Columns = {};
  for (const field of MAPPED_FIELDS) {
    const label = spec.columns[field];
    if (label === undefined) {
      continue;
    }
    const index = byKey.get(labelKey(label));
    if (index === undefined) {
      return null;
    }
    columns[field] = index;
  }
  return columns;
}

/** A sheet's raw-cell writer: each label's key and its JSON size are worked out once, not per row. */
function rawCellsOf(labels: readonly string[]): (row: readonly CellValue[]) => Record<string, string> {
  const keys: { label: string; size: number }[] = [];
  const keyAt = (index: number) => {
    let key = keys[index];
    if (key === undefined) {
      const label = (labels[index] ?? "").slice(0, 120) || `#${index + 1}`;
      key = { label, size: JSON.stringify(label).length };
      keys[index] = key;
    }
    return key;
  };
  return (row) => {
    const raw: Record<string, string> = {};
    let size = 2;
    row.forEach((cell, index) => {
      const text = cellText(cell).slice(0, RAW_VALUE_CHARS);
      const { label, size: labelSize } = keyAt(index);
      if (text === "" || label in raw) {
        return;
      }
      const added = labelSize + JSON.stringify(text).length + 2;
      if (size + added <= MAX_RAW_CHARS) {
        raw[label] = text;
        size += added;
      }
    });
    return raw;
  };
}

function isSkipped(row: readonly CellValue[], prefixes: readonly string[]): boolean {
  const first = row.find((cell) => !isEmptyCell(cell));
  if (first === undefined) {
    return true;
  }
  const key = labelKey(cellText(first));
  return prefixes.some((prefix) => key.startsWith(prefix));
}

function optionalText(value: CellValue, max: number): string | undefined {
  const text = cellText(value);
  return text === "" ? undefined : text.slice(0, max);
}

interface RowOutcome {
  row: Omit<NormalisedRow, "lineNo" | "raw"> | null;
  error: { field: MappedField; code: RowErrorCode; cell: CellValue } | null;
}

function resolveKind(spec: MappingSpec, amountMinor: number, kindCell: CellValue, flagCell: CellValue): LineKind | null {
  switch (spec.kind.source) {
    case "sign":
      return amountMinor < 0 ? "clawback" : "renewal";
    case "column": {
      const code = labelKey(cellText(kindCell));
      const entry = Object.entries(spec.kind.codes).find(([key]) => labelKey(key) === code);
      return entry?.[1] ?? null;
    }
    case "flag": {
      const flag = labelKey(cellText(flagCell));
      return spec.kind.yes.some((yes) => labelKey(yes) === flag) ? "clawback" : "renewal";
    }
  }
}

/** One data row → a normalised line or the first thing wrong with it. */
function mapRow(spec: MappingSpec, columns: Columns, row: readonly CellValue[]): RowOutcome {
  const cell = (field: MappedField): CellValue => {
    const index = columns[field];
    return index === undefined ? null : (row[index] ?? null);
  };
  const fail = (field: MappedField, code: RowErrorCode): RowOutcome => ({ row: null, error: { field, code, cell: cell(field) } });

  const policyNumberRaw = cellText(cell("policyNumber"));
  if (policyNumberRaw === "") {
    return fail("policyNumber", "policy_missing");
  }
  if (policyNumberRaw.length > MAX_POLICY_NUMBER) {
    return fail("policyNumber", "policy_too_long");
  }
  if (canonicalKey(policyNumberRaw) === "") {
    return fail("policyNumber", "policy_invalid");
  }

  const amount = parseAmount(cell("amount"), spec.decimal);
  if (amount === null) {
    return fail("amount", "amount_missing");
  }
  if (!amount.ok) {
    return fail("amount", amount.code === "out_of_range" ? "amount_out_of_range" : "amount_invalid");
  }

  const premium = parseAmount(cell("premiumBase"), spec.decimal);
  if (premium !== null && !premium.ok) {
    return fail("premiumBase", "premium_invalid");
  }
  const date = parseDate(cell("lineDate"), spec.dates);
  if (date !== null && !date.ok) {
    return fail("lineDate", "date_invalid");
  }
  const period = date === null ? parsePeriod(cell("period")) : null;
  if (period !== null && !period.ok) {
    return fail("period", "date_invalid");
  }
  const months = parseMonths(cell("monthsInForce"));
  if (months !== null && !months.ok) {
    return fail("monthsInForce", "months_invalid");
  }
  const kind = resolveKind(spec, amount.value, cell("kind"), cell("clawbackFlag"));
  if (kind === null) {
    return fail("kind", "kind_unknown");
  }

  // A clawback is money going back, whatever sign the insurer prints.
  const amountMinor = kind === "clawback" ? -Math.abs(amount.value) : amount.value;
  const lineDate = date?.ok === true ? date.value : period?.ok === true ? period.value : undefined;
  const clientNameRaw = optionalText(cell("clientName"), MAX_CLIENT_NAME);
  const productRaw = optionalText(cell("product"), MAX_PRODUCT);
  const vehicleRef = optionalText(cell("vehicleRef"), MAX_VEHICLE_REF);
  return {
    row: {
      kind,
      policyNumberRaw,
      amountMinor,
      ...(clientNameRaw === undefined ? {} : { clientNameRaw }),
      ...(productRaw === undefined ? {} : { productRaw }),
      ...(vehicleRef === undefined ? {} : { vehicleRef }),
      ...(lineDate === undefined ? {} : { lineDate }),
      ...(premium?.ok === true ? { premiumBaseMinor: premium.value } : {}),
      ...(months?.ok === true ? { monthsInForce: months.value } : {}),
    },
    error: null,
  };
}

function previewCells(columns: Columns, row: readonly CellValue[]): Partial<Record<MappedField, string>> {
  const cells: Partial<Record<MappedField, string>> = {};
  for (const [field, index] of Object.entries(columns) as [MappedField, number][]) {
    cells[field] = cellText(row[index] ?? null);
  }
  return cells;
}

/**
 * Reads the data rows of every sheet the spec selects (ADR 0008 `mapRows` →
 * `normalise` → `validate`): blank rows and footers are skipped, valid rows
 * become numbered lines, invalid ones become row errors that are reported
 * and not imported.
 */
export function mapRows(sheets: readonly SheetData[], spec: MappingSpec, maxRows: number): { ok: true; value: MappedRows } | { ok: false; code: MapFailure } {
  const prefixes = spec.skipPrefixes.map(labelKey);
  const result: MappedRows = { rows: [], errors: [], errorCount: 0, amountTotalMinor: 0, preview: [], formulaCells: 0, labels: [] };
  let dataRows = 0;

  for (const sheet of sheets) {
    const labels = headerLabels(sheet, { row: spec.headerRow, rows: spec.headerRows });
    const columns = columnIndexes(labels, spec);
    if (columns === null) {
      return { ok: false, code: "header_mismatch" };
    }
    const rawCells = rawCellsOf(labels);
    if (result.labels.length === 0) {
      result.labels = labels;
    }
    for (let r = spec.headerRow - 1 + spec.headerRows; r < sheet.rows.length; r += 1) {
      const row = sheet.rows[r] ?? [];
      if (isSkipped(row, prefixes)) {
        continue;
      }
      dataRows += 1;
      if (dataRows > maxRows) {
        return { ok: false, code: "too_many_rows" };
      }
      let formula = false;
      for (let c = 0; c < row.length; c += 1) {
        if (sheet.formulaCells.has(r * FORMULA_COLUMNS + c)) {
          formula = true;
          result.formulaCells += 1;
        }
      }
      const outcome = mapRow(spec, columns, row);
      const sourceRow = r + 1;
      let error: RowError | null = null;
      if (outcome.error !== null) {
        error = {
          sheet: sheet.name,
          sourceRow,
          field: outcome.error.field,
          code: outcome.error.code,
          value: cellText(outcome.error.cell).slice(0, ERROR_VALUE_CHARS),
        };
        result.errorCount += 1;
        if (result.errors.length < MAX_REPORTED_ERRORS) {
          result.errors.push(error);
        }
      } else if (outcome.row !== null) {
        result.rows.push({ ...outcome.row, lineNo: result.rows.length + 1, raw: rawCells(row) });
        result.amountTotalMinor += outcome.row.amountMinor;
      }
      if (result.preview.length < PREVIEW_ROWS) {
        const parsed = outcome.row;
        result.preview.push({
          sheet: sheet.name,
          sourceRow,
          cells: previewCells(columns, row),
          parsed:
            parsed === null
              ? null
              : {
                  kind: parsed.kind,
                  amountMinor: parsed.amountMinor,
                  ...(parsed.premiumBaseMinor === undefined ? {} : { premiumBaseMinor: parsed.premiumBaseMinor }),
                  ...(parsed.lineDate === undefined ? {} : { lineDate: parsed.lineDate }),
                },
          error,
          formula,
        });
      }
    }
  }
  return { ok: true, value: result };
}
