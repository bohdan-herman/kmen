import { z } from "@/shared/zod";

/**
 * How to read one insurer's statement layout (ADR 0008). Stored per insurer
 * as a `mapping_template`, produced by the mapper, and validated again on the
 * server before it is saved. Columns are mapped by their header text, so a
 * reordered export still reads correctly.
 */

export const MAPPED_FIELDS = [
  "policyNumber",
  "clientName",
  "product",
  "vehicleRef",
  "lineDate",
  "period",
  "premiumBase",
  "amount",
  "kind",
  "clawbackFlag",
  "monthsInForce",
] as const;

export type MappedField = (typeof MAPPED_FIELDS)[number];

/** Without these a line cannot be matched (04-screens §4.1). */
export const REQUIRED_FIELDS = ["policyNumber", "amount"] as const satisfies readonly MappedField[];

export const LINE_KINDS = ["acquisition", "renewal", "clawback", "adjustment", "bonus", "unknown"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

export const ENCODINGS = ["utf-8", "windows-1250"] as const;
export type Encoding = (typeof ENCODINGS)[number];

export const DELIMITERS = [";", ",", "\t"] as const;

/** Text dates; numeric cells in a date column are Excel serials whatever this says. */
export const DATE_FORMATS = ["d.m.yyyy", "d.m.yy", "yyyy-mm-dd"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

const label = z.string().trim().min(1).max(120);
const code = z.string().trim().min(1).max(20);

const kindRule = z.discriminatedUnion("source", [
  /** Negative amounts are clawbacks, the rest renewal commission. */
  z.strictObject({ source: z.literal("sign") }),
  /** A type column with codes (`Z`/`N`/`S`); unknown codes are row errors. */
  z.strictObject({
    source: z.literal("column"),
    codes: z.record(code, z.enum(LINE_KINDS)).refine((codes) => Object.keys(codes).length >= 1 && Object.keys(codes).length <= 20),
  }),
  /** A clawback flag column (`Storno` = `A`); amounts may be positive. */
  z.strictObject({ source: z.literal("flag"), yes: z.array(code).min(1).max(5) }),
]);

const sheets = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("first") }),
  /** Every sheet has the same header (one sheet per product line). */
  z.strictObject({ mode: z.literal("all") }),
  z.strictObject({ mode: z.literal("named"), name: z.string().min(1).max(31) }),
]);

export const mappingSpecSchema = z
  .strictObject({
    version: z.literal(1),
    sheets,
    /** 1-based row of the (first) header row. */
    headerRow: z.int().min(1).max(50),
    /** Two rows: a merged group label over sub-labels (`Smlouva` over `Číslo` + `Pojistník`). */
    headerRows: z.union([z.literal(1), z.literal(2)]),
    csv: z.strictObject({ delimiter: z.enum(DELIMITERS), encoding: z.enum(ENCODINGS) }).optional(),
    columns: z.partialRecord(z.enum(MAPPED_FIELDS), label),
    decimal: z.enum([",", "."]),
    dates: z.enum(DATE_FORMATS),
    kind: kindRule,
    /** Rows whose first non-empty cell starts with one of these are footers or subtotals. */
    skipPrefixes: z.array(z.string().trim().min(1).max(30)).max(10),
  })
  .superRefine((spec, ctx) => {
    for (const field of REQUIRED_FIELDS) {
      if (spec.columns[field] === undefined) {
        ctx.addIssue({ code: "custom", path: ["columns", field], message: "required" });
      }
    }
    if (spec.kind.source === "column" && spec.columns.kind === undefined) {
      ctx.addIssue({ code: "custom", path: ["columns", "kind"], message: "required" });
    }
    if (spec.kind.source === "flag" && spec.columns.clawbackFlag === undefined) {
      ctx.addIssue({ code: "custom", path: ["columns", "clawbackFlag"], message: "required" });
    }
    const labels = Object.values(spec.columns).map((value) => labelKey(value));
    if (new Set(labels).size !== labels.length) {
      ctx.addIssue({ code: "custom", path: ["columns"], message: "duplicate" });
    }
  });

export type MappingSpec = z.infer<typeof mappingSpecSchema>;

/** Footer and subtotal words every layout skips unless the spec says otherwise. */
export const DEFAULT_SKIP_PREFIXES = ["Celkem", "Součet", "Mezisoučet", "Total", "Subtotal"];

/**
 * The comparable form of a header label or code: lower case, no diacritics,
 * single spaces. `Částka ` and `castka` are the same column.
 */
export function labelKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** The mapper's "save as template" (US-12): a new version of the named template for the insurer. */
export const saveMappingTemplateInput = z.strictObject({
  insurerId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  spec: mappingSpecSchema,
});

/** Settings › Šablony: delete one unused version (04-screens §11). */
export const deleteMappingTemplateInput = z.strictObject({
  orgId: z.uuid(),
  templateId: z.uuid(),
});
