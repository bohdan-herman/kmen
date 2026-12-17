import { describe, expect, it } from "vitest";

import type { MappingSpec } from "@/features/imports/schemas";
import { messageFileId, type ToWorker, toWorkerSchema } from "@/features/imports/worker/protocol";

/**
 * The parser worker reads only messages of its protocol (CodeQL
 * js/missing-origin-check): every message the page sends passes, anything
 * else is ignored, and a malformed message that names a file can still be
 * answered so the page is not left waiting.
 */

const SPEC: MappingSpec = { version: 1, sheets: { mode: "first" }, headerRow: 1, headerRows: 1, columns: { policyNumber: "Smlouva", amount: "Provize" }, decimal: ",", dates: "d.m.yyyy", kind: { source: "sign" }, skipPrefixes: [] };

const PARSE: ToWorker = {
  type: "parse",
  id: "file-1",
  bytes: new ArrayBuffer(8),
  fileName: "Lipova_2026-11.xlsx",
  templates: [{ templateId: "t-1", insurerId: "i-1", name: "Lipová 2025", version: 2, spec: SPEC }],
  insurers: [{ id: "i-1", name: "Lipová pojišťovna, a.s.", shortCode: "LIP" }],
};

const PAGE_MESSAGES: ToWorker[] = [
  PARSE,
  // A suggestion for an unmapped file can be incomplete: the parser judges it, not the envelope.
  { type: "remap", id: "file-1", mapping: { templateId: null, insurerId: "i-1", spec: { ...SPEC, columns: {} } }, encoding: null },
  { type: "remap", id: "file-1", mapping: null, encoding: "windows-1250" },
  { type: "chunk", id: "file-1", index: 0 },
  { type: "release", id: "file-1" },
];

describe("parser worker protocol", () => {
  it("accepts every message the page sends", () => {
    for (const message of PAGE_MESSAGES) {
      expect(toWorkerSchema.safeParse(message).success, message.type).toBe(true);
    }
  });

  it.each([
    ["no object", "parse"],
    ["an unknown type", { type: "eval", id: "file-1" }],
    ["bytes that are not an ArrayBuffer", { ...PARSE, bytes: "UEsDBA==" }],
    ["a spec that is not an object", { type: "remap", id: "file-1", mapping: { templateId: null, insurerId: "i-1", spec: "x" }, encoding: null }],
    ["an unknown encoding", { type: "remap", id: "file-1", mapping: null, encoding: "latin-1" }],
    ["a negative chunk index", { type: "chunk", id: "file-1", index: -1 }],
    ["a missing id", { type: "release" }],
  ])("rejects %s", (_name, message) => {
    expect(toWorkerSchema.safeParse(message).success).toBe(false);
  });

  it("finds the file a malformed message names, and nothing in one without an id", () => {
    expect(messageFileId.safeParse({ type: "eval", id: "file-1" })).toMatchObject({ success: true, data: { id: "file-1" } });
    expect(messageFileId.safeParse({ type: "eval" }).success).toBe(false);
  });
});
