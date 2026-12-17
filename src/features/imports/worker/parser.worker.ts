/// <reference lib="webworker" />
import { type ChosenMapping, parseWorkbook, readWorkbook, type Workbook } from "@/features/imports/parser";
import { chunkBody } from "@/features/imports/parser/chunks";
import type { NormalisedRow } from "@/features/imports/schemas";
import { sha256Hex } from "@/shared/sha256";

import { type FromWorker, messageFileId, type ToWorker, toWorkerSchema } from "./protocol";

/**
 * The parser worker (ADR 0008): parses off the main thread and keeps each
 * file's bytes, sheets and rows so re-mapping and chunking need no re-read.
 * Nothing here talks to the network; the page uploads the chunks.
 */
declare const self: DedicatedWorkerGlobalScope;

interface Entry {
  bytes: Uint8Array<ArrayBuffer>;
  fileName: string;
  workbook: Workbook;
  templates: Extract<ToWorker, { type: "parse" }>["templates"];
  insurers: Extract<ToWorker, { type: "parse" }>["insurers"];
  rows: NormalisedRow[];
}

const files = new Map<string, Entry>();

function post(message: FromWorker): void {
  self.postMessage(message);
}

async function parse(message: Extract<ToWorker, { type: "parse" }>): Promise<void> {
  const bytes = new Uint8Array(message.bytes);
  post({ type: "progress", id: message.id, stage: "reading" });
  const read = readWorkbook(bytes, undefined, undefined);
  if (!read.ok) {
    post({ type: "failed", id: message.id, code: read.code });
    return;
  }
  post({ type: "progress", id: message.id, stage: "mapping" });
  const outcome = parseWorkbook(read.workbook, { fileName: message.fileName, templates: message.templates, insurers: message.insurers });
  if (!outcome.ok) {
    post({ type: "failed", id: message.id, code: outcome.code });
    return;
  }
  files.set(message.id, { bytes, fileName: message.fileName, workbook: read.workbook, templates: message.templates, insurers: message.insurers, rows: outcome.rows });
  post({ type: "parsed", id: message.id, fileSha256: await sha256Hex(bytes), sizeBytes: bytes.byteLength, statement: outcome.statement });
}

async function remap(id: string, mapping: ChosenMapping | null, encoding: Extract<ToWorker, { type: "remap" }>["encoding"]): Promise<void> {
  const entry = files.get(id);
  if (entry === undefined) {
    post({ type: "failed", id, code: "internal" });
    return;
  }
  const csvEncoding = encoding ?? mapping?.spec.csv?.encoding;
  if (entry.workbook.fileKind === "csv" && csvEncoding !== undefined && csvEncoding !== entry.workbook.encoding) {
    const read = readWorkbook(entry.bytes, csvEncoding, mapping?.spec.csv?.delimiter);
    if (!read.ok) {
      post({ type: "failed", id, code: read.code });
      return;
    }
    entry.workbook = read.workbook;
  }
  post({ type: "progress", id, stage: "mapping" });
  const outcome = parseWorkbook(entry.workbook, {
    fileName: entry.fileName,
    templates: entry.templates,
    insurers: entry.insurers,
    ...(mapping === null ? {} : { mapping }),
  });
  if (!outcome.ok) {
    post({ type: "failed", id, code: outcome.code });
    return;
  }
  entry.rows = outcome.rows;
  post({ type: "parsed", id, fileSha256: await sha256Hex(entry.bytes), sizeBytes: entry.bytes.byteLength, statement: outcome.statement });
}

async function chunk(id: string, index: number): Promise<void> {
  const entry = files.get(id);
  if (entry === undefined) {
    post({ type: "failed", id, code: "internal" });
    return;
  }
  const body = chunkBody(entry.rows, index);
  post({ type: "chunk", id, index, body, sha256: await sha256Hex(body) });
}

async function handle(message: ToWorker): Promise<void> {
  switch (message.type) {
    case "parse":
      return parse(message);
    case "remap":
      return remap(message.id, message.mapping, message.encoding);
    case "chunk":
      return chunk(message.id, message.index);
    case "release":
      files.delete(message.id);
      return;
  }
}

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  // Only the page that created this dedicated worker can post to it. Its
  // messages arrive through the worker's own port, which leaves `origin`
  // empty (HTML "message port post message steps"); a window's postMessage
  // always carries one. Anything else, or any shape outside the protocol,
  // is not read.
  if (event.origin !== "") {
    return;
  }
  const message = toWorkerSchema.safeParse(event.data);
  if (!message.success) {
    const named = messageFileId.safeParse(event.data);
    if (named.success) {
      post({ type: "failed", id: named.data.id, code: "internal" });
    }
    return;
  }
  handle(message.data).catch(() => {
    // Never echo library errors (they can quote file content); the page shows a generic failure.
    post({ type: "failed", id: message.data.id, code: "internal" });
  });
});

// Papa Parse installs its own `onmessage` when it thinks it runs as its worker; ours uses listeners.
self.onmessage = null;
