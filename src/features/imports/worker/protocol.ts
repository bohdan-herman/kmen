import type { ChosenMapping, InsurerHint, ParsedStatement, ParseFailure, TemplateCandidate } from "@/features/imports/parser";
import type { Encoding } from "@/features/imports/schemas";

/**
 * The typed message protocol between the import page and the parser worker
 * (ADR 0008). `id` is the page's own id for a dropped file; the worker keeps
 * the file's bytes, sheets and rows under it until `release`.
 */
export type ToWorker =
  | {
      type: "parse";
      id: string;
      /** Transferred, not copied. */
      bytes: ArrayBuffer;
      fileName: string;
      templates: TemplateCandidate[];
      insurers: InsurerHint[];
    }
  /** Read the same file again: another mapping (mapper, template pick) or another CSV encoding. */
  | { type: "remap"; id: string; mapping: ChosenMapping | null; encoding: Encoding | null }
  | { type: "chunk"; id: string; index: number }
  | { type: "release"; id: string };

export type WorkerFailure = ParseFailure | "internal";

export type FromWorker =
  | { type: "progress"; id: string; stage: "reading" | "mapping" }
  | { type: "parsed"; id: string; fileSha256: string; sizeBytes: number; statement: ParsedStatement }
  | { type: "chunk"; id: string; index: number; body: string; sha256: string }
  | { type: "failed"; id: string; code: WorkerFailure };
