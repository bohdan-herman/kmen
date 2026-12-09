import type { Encoding, LineKind, MappedField, MappingSpec, NormalisedRow } from "@/features/imports/schemas";

/** A cell value as the readers hand it on: text, number, boolean or empty. Never a formula. */
export type CellValue = string | number | boolean | null;

export interface MergeRange {
  /** 0-based inclusive bounds. */
  s: { r: number; c: number };
  e: { r: number; c: number };
}

export interface SheetData {
  name: string;
  rows: CellValue[][];
  merges: MergeRange[];
  /** `row * FORMULA_COLUMNS + column` of cells that held a formula; only the fact is kept (T-IN-12). */
  formulaCells: ReadonlySet<number>;
}

/** Keys of `SheetData.formulaCells`: XLSX has at most 16,384 columns. */
export const FORMULA_COLUMNS = 16_384;

/**
 * Reads an XLSX workbook into sheets (ADR 0008 fallback 1): SheetJS today;
 * swapping the library means another function of this shape. CSV has its
 * own reader (csv-reader.ts).
 */
export type SheetReader = (bytes: Uint8Array, maxRows: number) => SheetData[];

/** A saved layout the parser may recognise. */
export interface TemplateCandidate {
  templateId: string;
  insurerId: string;
  name: string;
  version: number;
  spec: MappingSpec;
}

/** Insurers of the organisation, for the file-name hint. */
export interface InsurerHint {
  id: string;
  name: string;
  shortCode: string;
}

export type ParseFailure =
  | "empty"
  | "too_large"
  | "unsupported"
  | "zip_invalid"
  | "zip_too_large"
  | "too_many_sheets"
  | "unreadable"
  | "too_many_rows"
  | "header_mismatch";

export type RowErrorCode =
  | "policy_missing"
  | "policy_too_long"
  | "policy_invalid"
  | "amount_missing"
  | "amount_invalid"
  | "amount_out_of_range"
  | "premium_invalid"
  | "date_invalid"
  | "kind_unknown"
  | "months_invalid";

export interface RowError {
  sheet: string;
  /** 1-based row of the spreadsheet or CSV file. */
  sourceRow: number;
  field: MappedField;
  code: RowErrorCode;
  /** The offending cell as text (≤ 60 characters); shown in the browser only, never sent or logged. */
  value: string;
}

export interface PreviewRow {
  sheet: string;
  sourceRow: number;
  /** Cell text per mapped field, as in the file. */
  cells: Partial<Record<MappedField, string>>;
  /** Parsed values of a valid row. */
  parsed: { kind: LineKind; amountMinor: number; premiumBaseMinor?: number; lineDate?: string } | null;
  error: RowError | null;
  /** A cell of this row held a formula; its value was used. */
  formula: boolean;
}

export type FileStatus = "ready" | "needs_insurer" | "needs_mapping";

export interface HeaderPosition {
  /** 1-based. */
  row: number;
  rows: 1 | 2;
}

export interface ParsedStatement {
  fileKind: "xlsx" | "csv";
  /** CSV only: the encoding used and whether it was a fallback guess. */
  encoding: Encoding | null;
  encodingGuessed: boolean;
  delimiter: string | null;
  sheetNames: string[];
  /** The first rows of each sheet as text, for the mapper (≤ 30 rows × 40 columns). */
  samples: { sheet: string; rows: string[][] }[];
  status: FileStatus;
  templateId: string | null;
  insurerId: string | null;
  /** The spec the rows were read with; a suggestion when the file needs mapping. */
  spec: MappingSpec | null;
  /** Header found for the suggestion (needs mapping) or used by the spec. */
  header: HeaderPosition | null;
  labels: string[];
  suggested: Partial<Record<MappedField, string>>;
  rowCount: number;
  errorCount: number;
  amountTotalMinor: number;
  chunkCount: number;
  preview: PreviewRow[];
  errors: RowError[];
  formulaCells: number;
}

export type ParseOutcome = { ok: true; statement: ParsedStatement; rows: NormalisedRow[] } | { ok: false; code: ParseFailure };
