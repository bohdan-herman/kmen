import { z } from "@/shared/zod";

import { DATE_FORMATS, MAPPED_FIELDS } from "@/features/imports/schemas";

import { isMasked } from "./mask";

export { isMasked, maskCell } from "./mask";

/** Payload limits of `POST /api/ai/suggest-mapping` (ADR 0012). */
export const SUGGEST_MAX_BYTES = 16 * 1024;
export const SUGGEST_MAX_COLUMNS = 40;
export const SUGGEST_MAX_ROWS = 12;
/** Sample rows the mapper sends; the server accepts a little slack. */
export const SUGGEST_SAMPLE_ROWS = 10;

const header = z.string().max(120);
const cell = z.string().max(120);

/** What the browser sends: header labels as they are, sample rows masked. */
export const suggestMappingRequestSchema = z
  .strictObject({
    orgId: z.uuid(),
    headers: z.array(header).min(1).max(SUGGEST_MAX_COLUMNS),
    rows: z.array(z.array(cell).max(SUGGEST_MAX_COLUMNS)).max(SUGGEST_MAX_ROWS),
  })
  .superRefine((request, ctx) => {
    request.rows.forEach((row, rowIndex) => {
      row.forEach((value, column) => {
        if (!isMasked(value)) {
          ctx.addIssue({ code: "custom", path: ["rows", rowIndex, column], message: "not_masked" });
        }
      });
    });
  });

export type SuggestMappingRequest = z.infer<typeof suggestMappingRequestSchema>;

export const CONFIDENCES = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/**
 * The model's answer, as the structured-output schema constrains it and zod
 * re-checks it: a field per column index, a confidence, and the number, date
 * and clawback rules it recognised (null when unsure).
 */
export const modelSuggestionSchema = z.strictObject({
  columns: z
    .array(
      z.strictObject({
        index: z.int().min(0).max(SUGGEST_MAX_COLUMNS - 1),
        field: z.enum(MAPPED_FIELDS),
        confidence: z.enum(CONFIDENCES),
      }),
    )
    .max(SUGGEST_MAX_COLUMNS),
  decimal: z.enum([",", "."]).nullable(),
  dates: z.enum(DATE_FORMATS).nullable(),
  kindSource: z.enum(["sign", "column", "flag"]).nullable(),
});

export type ModelSuggestion = z.infer<typeof modelSuggestionSchema>;

/** The same contract as JSON Schema for `output_config.format` (structured outputs). */
export const MODEL_SUGGESTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["columns", "decimal", "dates", "kindSource"],
  properties: {
    columns: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "field", "confidence"],
        properties: {
          index: { type: "integer" },
          field: { type: "string", enum: [...MAPPED_FIELDS] },
          confidence: { type: "string", enum: [...CONFIDENCES] },
        },
      },
    },
    decimal: { anyOf: [{ type: "string", enum: [",", "."] }, { type: "null" }] },
    dates: { anyOf: [{ type: "string", enum: [...DATE_FORMATS] }, { type: "null" }] },
    kindSource: { anyOf: [{ type: "string", enum: ["sign", "column", "flag"] }, { type: "null" }] },
  },
} as const;

/**
 * What the route answers. `unavailable` (refused, truncated twice or an
 * invalid answer) and `failed` (timeout, provider error) both mean "map by
 * hand"; only `failed` offers one retry. `budget` names which cap ran out.
 */
export type SuggestMappingResponse =
  | { status: "suggested"; suggestion: ModelSuggestion }
  | { status: "unavailable" }
  | { status: "failed" }
  | { status: "budget"; scope: "day" | "month" };
