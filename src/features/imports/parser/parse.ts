import {
  chunkCountFor,
  DEFAULT_SKIP_PREFIXES,
  type Encoding,
  type MappingSpec,
  MAX_FILE_BYTES,
  MAX_ROWS,
  REQUIRED_FIELDS,
} from "@/features/imports/schemas";

import { readCsv } from "./csv-reader";
import { decodeText } from "./decode";
import { detectTemplate, insurerFromFileName, sheetsFor } from "./detect";
import { guessHeader, headerLabels, locateHeader } from "./header";
import { mapRows } from "./map-rows";
import { readXlsx } from "./sheetjs-reader";
import { sniff } from "@/shared/file-sniff";
import { suggestColumns } from "./synonyms";
import type { InsurerHint, ParsedStatement, ParseFailure, ParseOutcome, SheetData, TemplateCandidate } from "./types";
import { cellText } from "./values";
import { checkZip } from "./zip-guard";

/** Rows read beyond the data limit, for title blocks and headers above the data. */
const HEADER_ALLOWANCE = 60;
const SAMPLE_ROWS = 30;
const SAMPLE_COLUMNS = 40;
const SAMPLE_CELL_CHARS = 60;

/** The mapping the user chose in the mapper, or a template they picked. */
export interface ChosenMapping {
  templateId: string | null;
  insurerId: string;
  spec: MappingSpec;
}

export interface ParseInput {
  bytes: Uint8Array;
  fileName: string;
  /** CSV only: decode with this instead of detecting. */
  encoding?: Encoding | undefined;
  /** Read with this mapping instead of detecting one. */
  mapping?: ChosenMapping | undefined;
  templates: readonly TemplateCandidate[];
  insurers: readonly InsurerHint[];
}

export interface Workbook {
  fileKind: "xlsx" | "csv";
  sheets: SheetData[];
  encoding: Encoding | null;
  encodingGuessed: boolean;
  delimiter: string | null;
}

/**
 * Bytes → sheets, behind every guard (T-IN-10): size, type by magic bytes,
 * zip central directory, row limit. Kept separate so a re-mapping in the
 * mapper does not read the file again.
 */
export function readWorkbook(bytes: Uint8Array, encoding: Encoding | undefined, delimiter: string | undefined): { ok: true; workbook: Workbook } | { ok: false; code: ParseFailure } {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return { ok: false, code: "too_large" };
  }
  const kind = sniff(bytes);
  if (kind === "empty" || kind === "unsupported") {
    return { ok: false, code: kind };
  }
  const maxRows = MAX_ROWS + HEADER_ALLOWANCE;
  if (kind === "xlsx") {
    const zip = checkZip(bytes);
    if (!zip.ok) {
      return { ok: false, code: zip.code };
    }
    try {
      return { ok: true, workbook: { fileKind: "xlsx", sheets: readXlsx(bytes, maxRows), encoding: null, encodingGuessed: false, delimiter: null } };
    } catch {
      return { ok: false, code: "unreadable" };
    }
  }
  const decoded = decodeText(bytes, encoding);
  const csv = readCsv(decoded.text, delimiter, maxRows);
  return {
    ok: true,
    workbook: { fileKind: "csv", sheets: [csv.sheet], encoding: decoded.encoding, encodingGuessed: decoded.guessed, delimiter: csv.delimiter },
  };
}

function samples(sheets: readonly SheetData[]): ParsedStatement["samples"] {
  return sheets.map((sheet) => ({
    sheet: sheet.name,
    rows: sheet.rows.slice(0, SAMPLE_ROWS).map((row) => row.slice(0, SAMPLE_COLUMNS).map((cell) => cellText(cell).slice(0, SAMPLE_CELL_CHARS))),
  }));
}

/**
 * A suggested spec for an unknown layout: the header the synonyms point at,
 * the columns they name, Czech number and date conventions, kind by sign.
 */
function suggestSpec(workbook: Workbook): Pick<ParsedStatement, "header" | "labels" | "suggested" | "spec"> {
  const first = workbook.sheets[0];
  const header = first === undefined ? null : (locateHeader(first) ?? guessHeader(first));
  if (first === undefined || header === null) {
    return { header: null, labels: [], suggested: {}, spec: null };
  }
  const labels = headerLabels(first, header);
  const suggested = suggestColumns(labels);
  const spec: MappingSpec = {
    version: 1,
    sheets: { mode: "first" },
    headerRow: header.row,
    headerRows: header.rows,
    ...(workbook.fileKind === "csv" && workbook.encoding !== null
      ? { csv: { delimiter: workbook.delimiter === "," || workbook.delimiter === "\t" ? workbook.delimiter : ";", encoding: workbook.encoding } }
      : {}),
    columns: suggested,
    decimal: ",",
    dates: "d.m.yyyy",
    kind: { source: "sign" },
    skipPrefixes: DEFAULT_SKIP_PREFIXES,
  };
  return { header, labels, suggested, spec };
}

/** Reads already-loaded sheets with a spec, or detects one (the worker's "re-map" path). */
export function parseWorkbook(workbook: Workbook, input: Omit<ParseInput, "bytes" | "encoding">): ParseOutcome {
  const base = {
    fileKind: workbook.fileKind,
    encoding: workbook.encoding,
    encodingGuessed: workbook.encodingGuessed,
    delimiter: workbook.delimiter,
    sheetNames: workbook.sheets.map((sheet) => sheet.name),
    samples: samples(workbook.sheets),
  };
  const hinted = insurerFromFileName(input.fileName, input.insurers);
  const template = input.mapping === undefined ? detectTemplate(workbook.sheets, workbook.fileKind, input.templates, hinted) : null;
  const chosen = input.mapping ?? (template === null ? null : { templateId: template.templateId, insurerId: template.insurerId, spec: template.spec });

  if (chosen === null) {
    const suggestion = suggestSpec(workbook);
    const complete = REQUIRED_FIELDS.every((field) => suggestion.suggested[field] !== undefined);
    const statement: ParsedStatement = {
      ...base,
      ...suggestion,
      // An unknown layout whose columns are all recognised only needs to know the insurer.
      status: complete ? "needs_insurer" : "needs_mapping",
      templateId: null,
      insurerId: hinted,
      rowCount: 0,
      errorCount: 0,
      amountTotalMinor: 0,
      chunkCount: 0,
      preview: [],
      errors: [],
      formulaCells: 0,
    };
    return { ok: true, statement, rows: [] };
  }

  const mapped = mapRows(sheetsFor(workbook.sheets, chosen.spec), chosen.spec, MAX_ROWS);
  if (!mapped.ok) {
    return { ok: false, code: mapped.code };
  }
  const { rows, errors, errorCount, amountTotalMinor, preview, formulaCells, labels } = mapped.value;
  const statement: ParsedStatement = {
    ...base,
    status: "ready",
    templateId: chosen.templateId,
    insurerId: chosen.insurerId,
    spec: chosen.spec,
    header: { row: chosen.spec.headerRow, rows: chosen.spec.headerRows },
    labels,
    suggested: {},
    rowCount: rows.length,
    errorCount,
    amountTotalMinor,
    chunkCount: chunkCountFor(rows.length),
    preview,
    errors,
    formulaCells,
  };
  return { ok: true, statement, rows };
}

/**
 * The parser's entry point (ADR 0008): `decode` → `readSheet` →
 * `locateHeader` → `mapRows` → `normalise` → `validate`. Pure: no DOM, no
 * Node APIs, no server code — it runs in the browser worker, under Node in
 * the contract test, and could run in a Queue consumer.
 */
export function parseStatement(input: ParseInput): ParseOutcome {
  const read = readWorkbook(input.bytes, input.encoding ?? input.mapping?.spec.csv?.encoding, input.mapping?.spec.csv?.delimiter);
  if (!read.ok) {
    return { ok: false, code: read.code };
  }
  return parseWorkbook(read.workbook, input);
}
