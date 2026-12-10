import { z } from "@/shared/zod";

import {
  AMOUNT_LIMIT_MINOR,
  CHUNK_SIZE,
  chunkCountFor,
  MAX_CHUNKS,
  MAX_CLIENT_NAME,
  MAX_FILE_BYTES,
  MAX_POLICY_NUMBER,
  MAX_PRODUCT,
  MAX_RAW_CHARS,
  MAX_ROWS,
  MAX_VEHICLE_REF,
} from "./limits";
import { ENCODINGS, LINE_KINDS } from "./mapping-spec";

/**
 * Wire contracts of the import pipeline (architecture §9.1). The browser
 * builds these rows; the server parses every one again with the same schema
 * and never trusts what the browser computed (T-IN-01).
 */

/** `2026-11`: a statement month. */
export const isoMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

const amountMinor = z.int().min(-(AMOUNT_LIMIT_MINOR - 1)).max(AMOUNT_LIMIT_MINOR - 1);

/** The original cells of a line, label → text, at most 2 KB as JSON. */
export const rawCellsSchema = z
  .record(z.string().max(120), z.string().max(1_000))
  .refine((raw) => JSON.stringify(raw).length <= MAX_RAW_CHARS, { message: "raw_too_large" });

export const normalisedRowSchema = z
  .strictObject({
    /** 1-based position among the uploaded lines; chunk n holds lines n·2000+1 … */
    lineNo: z.int().min(1).max(MAX_ROWS),
    kind: z.enum(LINE_KINDS),
    policyNumberRaw: z.string().trim().min(1).max(MAX_POLICY_NUMBER),
    clientNameRaw: z.string().max(MAX_CLIENT_NAME).optional(),
    productRaw: z.string().max(MAX_PRODUCT).optional(),
    vehicleRef: z.string().max(MAX_VEHICLE_REF).optional(),
    lineDate: z.iso.date().optional(),
    premiumBaseMinor: amountMinor.optional(),
    amountMinor,
    monthsInForce: z.int().min(0).max(600).optional(),
    raw: rawCellsSchema,
  })
  // A clawback is money going back: never a positive amount (the parser negates flagged ones).
  .refine((row) => row.kind !== "clawback" || row.amountMinor <= 0, { message: "clawback_positive", path: ["amountMinor"] });

export type NormalisedRow = z.infer<typeof normalisedRowSchema>;

export const chunkBodySchema = z.strictObject({ rows: z.array(normalisedRowSchema).min(1).max(CHUNK_SIZE) });

/** `PUT /api/imports/{id}/chunks/{n}` — `Idempotency-Key: {importId}:{n}:{sha256 of the body}`. */
export const chunkIndexSchema = z.coerce.number().pipe(z.int().min(0).max(MAX_CHUNKS - 1));

export const FILE_KINDS = ["xlsx", "csv"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** `POST /api/statements` — register a file before its bytes are uploaded (ADR 0007). */
export const registerStatementInput = z.strictObject({
  orgId: z.uuid(),
  insurerId: z.uuid(),
  period: isoMonthSchema,
  originalName: z.string().trim().min(1).max(200),
  fileKind: z.enum(FILE_KINDS),
  sizeBytes: z.int().min(1).max(MAX_FILE_BYTES),
  sha256: sha256Schema,
});

export type RegisterStatementInput = z.infer<typeof registerStatementInput>;

/** `POST /api/imports` — declared up front so `complete` can check what arrived. */
export const createImportInput = z
  .strictObject({
    orgId: z.uuid(),
    fileId: z.uuid(),
    mappingTemplateId: z.uuid().nullable(),
    encoding: z.enum(ENCODINGS).nullable(),
    declaredRowCount: z.int().min(1).max(MAX_ROWS),
    declaredChunkCount: z.int().min(1).max(MAX_CHUNKS),
    declaredAmountMinor: z.int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
    /** Rows the browser skipped because of errors; shown in the summary. */
    skippedRowCount: z.int().min(0).max(MAX_ROWS),
    idempotencyKey: z.uuid(),
  })
  .refine((input) => input.declaredChunkCount === chunkCountFor(input.declaredRowCount), {
    message: "chunk_count",
    path: ["declaredChunkCount"],
  });

export type CreateImportInput = z.infer<typeof createImportInput>;

/** `Idempotency-Key` of a chunk; the hash must be the body's own. */
export function chunkIdempotencyKey(importId: string, index: number, bodySha256: string): string {
  return `${importId}:${index}:${bodySha256}`;
}
