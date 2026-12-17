import { describe, expect, it } from "vitest";

import { type FileEntry, importReducer, importTotals, initialImportState, isBusy, isImportable, newEntry } from "@/features/imports/components/import-state";
import type { ParsedFile } from "@/features/imports/components/parser-client";
import { parseStatement } from "@/features/imports/parser";
import { MAX_FILE_BYTES } from "@/features/imports/schemas";

/** The per-file state machine of the import page (03-components §27). */

const csv = new TextEncoder().encode("Číslo smlouvy;Klient;Provize\nP-1;Novák;100,50\nP-2;Dvořák;-20,00\n");

/** An unknown layout yields no rows until mapped, so read it with the spec the parser suggests. */
function parsedFile(overrides: Partial<ParsedFile["statement"]> = {}): ParsedFile {
  const detected = parseStatement({ bytes: csv, fileName: "vypis.csv", templates: [], insurers: [] });
  if (!detected.ok || detected.statement.spec === null) throw new Error("csv fixture not recognised");
  const mapping = { templateId: null, insurerId: "ins-1", spec: detected.statement.spec };
  const outcome = parseStatement({ bytes: csv, fileName: "vypis.csv", mapping, templates: [], insurers: [] });
  if (!outcome.ok) throw new Error(outcome.code);
  return { fileSha256: "f".repeat(64), sizeBytes: csv.byteLength, statement: { ...outcome.statement, status: "ready", insurerId: "ins-1", ...overrides } };
}

function entry(id: string, size = 100): FileEntry {
  return newEntry(new File([new Uint8Array(size)], `${id}.csv`), id, `key-${id}`);
}

describe("import state", () => {
  it("queues dropped files and focuses the first; oversized files never reach the worker", () => {
    const big = newEntry({ name: "velky.xlsx", size: MAX_FILE_BYTES + 1 } as File, "big", "k");
    expect(big.phase).toEqual({ kind: "unreadable", code: "too_large" });
    const state = importReducer(initialImportState, { type: "add", entries: [entry("a"), entry("b")] });
    expect(state.files.map((file) => file.phase.kind)).toEqual(["queued", "queued"]);
    expect(state.focusedId).toBe("a");
    expect(importReducer(state, { type: "add", entries: [entry("c")] }).focusedId).toBe("a");
  });

  it("walks a file from reading to done and keeps the parse time", () => {
    let state = importReducer(initialImportState, { type: "add", entries: [entry("a")] });
    state = importReducer(state, { type: "reading", id: "a" });
    state = importReducer(state, { type: "parsed", id: "a", parsed: parsedFile(), ms: 420 });
    expect(isImportable(state.files[0] as FileEntry)).toBe(true);
    for (const event of [{ type: "registering" }, { type: "uploading", chunk: 1, total: 2 }, { type: "paused" }, { type: "completing" }] as const) {
      state = importReducer(state, { type: "upload", id: "a", event });
      expect(isBusy(state.files[0] as FileEntry)).toBe(true);
    }
    state = importReducer(state, { type: "upload", id: "a", event: { type: "duplicate", uploadedAt: "2026-12-01T08:00:00.000Z" } });
    expect(state.files[0]?.phase).toEqual({ kind: "completing" });
    expect(state.files[0]?.duplicateUploadedAt).toBe("2026-12-01T08:00:00.000Z");
    state = importReducer(state, { type: "matching", id: "a", importId: "imp", rowCount: 2 });
    expect(isBusy(state.files[0] as FileEntry)).toBe(true);
    state = importReducer(state, { type: "matchProgress", id: "a", progress: { step: 6, of: 8 } });
    state = importReducer(state, { type: "matchProgress", id: "a", progress: { step: 4, of: 8 } });
    expect(state.files[0]?.phase).toEqual({ kind: "matching", importId: "imp", rowCount: 2, progress: { step: 6, of: 8 } });
    const summary = { totalLines: 2, matchedCount: 2, exceptionCount: 0, groupKeys: [] };
    state = importReducer(state, { type: "done", id: "a", importId: "imp", rowCount: 2, summary });
    expect(state.files[0]).toMatchObject({ phase: { kind: "done", rowCount: 2, summary }, parseMs: 420 });
    expect(isBusy(state.files[0] as FileEntry)).toBe(false);
    expect(isImportable(state.files[0] as FileEntry)).toBe(false);
  });

  it("keeps a failed file with its reason and retries it with a new key", () => {
    let state = importReducer(initialImportState, { type: "add", entries: [entry("a")] });
    state = importReducer(state, { type: "parsed", id: "a", parsed: parsedFile(), ms: 10 });
    state = importReducer(state, { type: "failed", id: "a", failure: { kind: "network" } });
    expect(state.files[0]?.phase).toEqual({ kind: "failed", failure: { kind: "network" } });
    state = importReducer(state, { type: "retry", id: "a", idempotencyKey: "key-2" });
    expect(state.files[0]).toMatchObject({ phase: { kind: "parsed" }, idempotencyKey: "key-2" });
    state = importReducer(state, { type: "parsed", id: "a", parsed: parsedFile(), ms: null });
    expect(state.files[0]?.parseMs).toBe(10);
  });

  it("moves the focus when the focused file is removed", () => {
    let state = importReducer(initialImportState, { type: "add", entries: [entry("a"), entry("b")] });
    state = importReducer(state, { type: "remove", id: "a" });
    expect(state).toMatchObject({ focusedId: "b", files: [{ id: "b" }] });
    state = importReducer(state, { type: "remove", id: "b" });
    expect(state.focusedId).toBeNull();
  });

  it("counts only importable files in the totals", () => {
    let state = importReducer(initialImportState, { type: "add", entries: [entry("ready"), entry("mapping"), entry("insurer"), entry("empty")] });
    state = importReducer(state, { type: "parsed", id: "ready", parsed: parsedFile(), ms: 1 });
    state = importReducer(state, { type: "parsed", id: "mapping", parsed: parsedFile({ status: "needs_mapping" }), ms: 1 });
    state = importReducer(state, { type: "parsed", id: "insurer", parsed: parsedFile({ insurerId: null }), ms: 1 });
    state = importReducer(state, { type: "parsed", id: "empty", parsed: parsedFile({ rowCount: 0 }), ms: 1 });
    expect(importTotals(state.files)).toEqual({ files: 1, rows: 2, amountMinor: 8_050 });
  });
});
