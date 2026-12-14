import { MAX_FILE_BYTES } from "@/features/imports/schemas";

import type { MatchProgress, MatchSummary } from "./match-poll";
import type { ParsedFile, ParserFailure } from "./parser-client";
import type { UploadEvent, UploadFailure } from "./upload";

/**
 * The import page's per-file state machine (03-components §27, 04-screens §4):
 * queued → reading → parsed (ready / needs insurer / needs mapping) →
 * registering → uploading ⇄ paused → completing → matching → done, with
 * failures that keep the file in the list together with what to do about it.
 * `done` without a summary means matching carries on in the background.
 */
export type FilePhase =
  | { kind: "queued" }
  | { kind: "reading" }
  | { kind: "unreadable"; code: ParserFailure | "too_large" }
  | { kind: "parsed" }
  | { kind: "registering" }
  | { kind: "uploading"; chunk: number; total: number }
  | { kind: "paused" }
  | { kind: "completing" }
  | { kind: "matching"; importId: string; rowCount: number; progress: MatchProgress | null }
  | { kind: "done"; importId: string; rowCount: number; summary: MatchSummary | null }
  | { kind: "failed"; failure: UploadFailure };

export interface FileEntry {
  id: string;
  file: File;
  name: string;
  sizeBytes: number;
  phase: FilePhase;
  parsed: ParsedFile | null;
  /** Milliseconds the worker took, for the "read in 0.6 s" line. */
  parseMs: number | null;
  /** Set by the server when these bytes were uploaded before (04-screens §4 "duplicate file"). */
  duplicateUploadedAt: string | null;
  /** Loaded from the library's stored originals: already uploaded by design, never a "duplicate" (M9 review m3). */
  fromLibrary: boolean;
  /** New for each import attempt; retries of one attempt reuse it. */
  idempotencyKey: string;
}

export interface ImportState {
  files: FileEntry[];
  focusedId: string | null;
}

export type ImportAction =
  | { type: "add"; entries: FileEntry[] }
  | { type: "remove"; id: string }
  | { type: "focus"; id: string }
  | { type: "reading"; id: string }
  | { type: "parsed"; id: string; parsed: ParsedFile; ms: number | null }
  | { type: "unreadable"; id: string; code: ParserFailure }
  | { type: "upload"; id: string; event: UploadEvent }
  | { type: "matching"; id: string; importId: string; rowCount: number }
  | { type: "matchProgress"; id: string; progress: MatchProgress }
  | { type: "done"; id: string; importId: string; rowCount: number; summary: MatchSummary | null }
  | { type: "failed"; id: string; failure: UploadFailure }
  | { type: "retry"; id: string; idempotencyKey: string };

export const initialImportState: ImportState = { files: [], focusedId: null };

/** A dropped file; oversized ones never reach the worker (T-IN-02). */
export function newEntry(file: File, id: string, idempotencyKey: string, fromLibrary = false): FileEntry {
  return {
    id,
    file,
    name: file.name,
    sizeBytes: file.size,
    phase: file.size > MAX_FILE_BYTES ? { kind: "unreadable", code: "too_large" } : { kind: "queued" },
    parsed: null,
    parseMs: null,
    duplicateUploadedAt: null,
    fromLibrary,
    idempotencyKey,
  };
}

function update(state: ImportState, id: string, change: (entry: FileEntry) => FileEntry): ImportState {
  return { ...state, files: state.files.map((entry) => (entry.id === id ? change(entry) : entry)) };
}

function phaseFor(event: UploadEvent, previous: FilePhase): FilePhase {
  switch (event.type) {
    case "registering":
      return { kind: "registering" };
    case "duplicate":
      return previous;
    case "uploading":
      return { kind: "uploading", chunk: event.chunk, total: event.total };
    case "paused":
      return { kind: "paused" };
    case "completing":
      return { kind: "completing" };
  }
}

export function importReducer(state: ImportState, action: ImportAction): ImportState {
  switch (action.type) {
    case "add":
      return { files: [...state.files, ...action.entries], focusedId: state.focusedId ?? action.entries[0]?.id ?? null };
    case "remove": {
      const files = state.files.filter((entry) => entry.id !== action.id);
      return { files, focusedId: state.focusedId === action.id ? (files[0]?.id ?? null) : state.focusedId };
    }
    case "focus":
      return { ...state, focusedId: action.id };
    case "reading":
      return update(state, action.id, (entry) => ({ ...entry, phase: { kind: "reading" } }));
    case "parsed":
      return update(state, action.id, (entry) => ({ ...entry, phase: { kind: "parsed" }, parsed: action.parsed, parseMs: action.ms ?? entry.parseMs }));
    case "unreadable":
      return update(state, action.id, (entry) => ({ ...entry, phase: { kind: "unreadable", code: action.code } }));
    case "upload":
      return update(state, action.id, (entry) => ({
        ...entry,
        phase: phaseFor(action.event, entry.phase),
        duplicateUploadedAt: action.event.type === "duplicate" ? action.event.uploadedAt : entry.duplicateUploadedAt,
      }));
    case "matching":
      return update(state, action.id, (entry) => ({ ...entry, phase: { kind: "matching", importId: action.importId, rowCount: action.rowCount, progress: null } }));
    case "matchProgress":
      // Progress only moves forward: a late answer never takes the bar back (04-screens §4).
      return update(state, action.id, (entry) =>
        entry.phase.kind === "matching" && (entry.phase.progress === null || action.progress.step >= entry.phase.progress.step)
          ? { ...entry, phase: { ...entry.phase, progress: action.progress } }
          : entry,
      );
    case "done":
      return update(state, action.id, (entry) => ({ ...entry, phase: { kind: "done", importId: action.importId, rowCount: action.rowCount, summary: action.summary } }));
    case "failed":
      return update(state, action.id, (entry) => ({ ...entry, phase: { kind: "failed", failure: action.failure } }));
    case "retry":
      return update(state, action.id, (entry) => ({ ...entry, phase: { kind: "parsed" }, idempotencyKey: action.idempotencyKey }));
  }
}

/** Parsed with a known insurer and layout, and with rows to send. */
export function isImportable(entry: FileEntry): boolean {
  const statement = entry.parsed?.statement;
  return entry.phase.kind === "parsed" && statement?.status === "ready" && statement.insurerId !== null && statement.rowCount > 0;
}

export function isBusy(entry: FileEntry): boolean {
  return ["registering", "uploading", "paused", "completing", "matching"].includes(entry.phase.kind);
}

/** The header totals of the files that will be imported (04-screens §4 hierarchy 3). */
export function importTotals(files: readonly FileEntry[]): { files: number; rows: number; amountMinor: number } {
  const ready = files.filter(isImportable);
  return {
    files: ready.length,
    rows: ready.reduce((total, entry) => total + (entry.parsed?.statement.rowCount ?? 0), 0),
    amountMinor: ready.reduce((total, entry) => total + (entry.parsed?.statement.amountTotalMinor ?? 0), 0),
  };
}
