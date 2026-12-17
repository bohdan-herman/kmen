import type { ChosenMapping, InsurerHint, ParsedStatement, ParseFailure, TemplateCandidate } from "@/features/imports/parser";
import { type Encoding, ENCODINGS, type MappingSpec } from "@/features/imports/schemas";
import { z } from "@/shared/zod";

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

/**
 * The shape of every message the worker accepts. A spec only has to be an
 * object here: judging it is the parser's job (the suggestion for an
 * unmapped file is incomplete on purpose), and the server re-validates
 * every row it is sent.
 */
const spec = z.custom<MappingSpec>((value) => typeof value === "object" && value !== null && !Array.isArray(value));
const fileId = z.string().min(1).max(100);

export const toWorkerSchema: z.ZodType<ToWorker> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("parse"),
    id: fileId,
    bytes: z.instanceof(ArrayBuffer),
    fileName: z.string(),
    templates: z.array(z.object({ templateId: z.string(), insurerId: z.string(), name: z.string(), version: z.int(), spec })),
    insurers: z.array(z.object({ id: z.string(), name: z.string(), shortCode: z.string() })),
  }),
  z.object({
    type: z.literal("remap"),
    id: fileId,
    mapping: z.object({ templateId: z.string().nullable(), insurerId: z.string(), spec }).nullable(),
    encoding: z.enum(ENCODINGS).nullable(),
  }),
  z.object({ type: z.literal("chunk"), id: fileId, index: z.int().min(0) }),
  z.object({ type: z.literal("release"), id: fileId }),
]);

/** Enough of a malformed message to answer the file it names, so the page is not left waiting. */
export const messageFileId = z.object({ id: fileId });

export type WorkerFailure = ParseFailure | "internal";

export type FromWorker =
  | { type: "progress"; id: string; stage: "reading" | "mapping" }
  | { type: "parsed"; id: string; fileSha256: string; sizeBytes: number; statement: ParsedStatement }
  | { type: "chunk"; id: string; index: number; body: string; sha256: string }
  | { type: "failed"; id: string; code: WorkerFailure };
