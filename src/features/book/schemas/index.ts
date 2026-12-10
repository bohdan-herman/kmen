import { z } from "@/shared/zod";

import { clientFieldsSchema } from "@/features/clients/schemas";
import { isIsoDay } from "@/shared/calendar-day";

/**
 * The book of business (US-30, US-31): the URL state of the table, the policy
 * form with its cross-field rules, inline edits and bulk assignment. Shared by
 * the browser and the server; the server parses every input again.
 */

export const PRODUCT_LINES = ["motor_liability", "motor_hull", "household", "property", "liability", "business", "travel", "life", "accident"] as const;
export type ProductLine = (typeof PRODUCT_LINES)[number];

export const PAYMENT_FREQUENCIES = ["monthly", "quarterly", "semiannual", "annual", "single"] as const;
export const TERM_KINDS = ["indefinite", "fixed_auto_renew", "fixed"] as const;
export const POLICY_STATUSES = ["active", "ended"] as const;
export const END_REASONS = ["notice_client", "notice_insurer", "non_payment", "ownership_change", "vehicle_deregistered", "expiry", "insured_event", "other"] as const;

/** Server-side sort keys of the book (ADR 0014); each has a keyset index or a bounded scan. */
export const BOOK_SORTS = ["updated", "number", "premium", "notice", "start"] as const;
export type BookSort = (typeof BOOK_SORTS)[number];

/** "Výpověď ≤ N dní": the renewal-window filter (US-30). */
export const RENEWAL_WINDOWS = [30, 60, 90] as const;

/** Columns the column chooser can hide; the policy number is the frozen identifier. */
export const BOOK_COLUMNS = ["client", "insurer", "product", "advisor", "premium", "notice", "sendBy", "status"] as const;
export type BookColumn = (typeof BOOK_COLUMNS)[number];

export const DENSITIES = ["compact", "comfortable"] as const;

/** Keyset page size (03 §9.2). */
export const BOOK_PAGE_SIZE = 100;

/** Bulk mutations take at most 1,000 rows (03 §19). */
export const BULK_MAX = 1_000;

const uuidList = z.array(z.uuid()).max(50);

/** What the table shows: filters, search and sort — the URL query string and a saved view's state. */
export const bookFilterSchema = z.object({
  q: z.string().trim().max(100).default(""),
  insurer: uuidList.default([]),
  advisor: uuidList.default([]),
  product: z.array(z.enum(PRODUCT_LINES)).max(PRODUCT_LINES.length).default([]),
  status: z.enum(POLICY_STATUSES).nullable().default("active"),
  window: z.union([z.literal(30), z.literal(60), z.literal(90)]).nullable().default(null),
  sort: z.enum(BOOK_SORTS).default("updated"),
  dir: z.enum(["asc", "desc"]).default("desc"),
});

export type BookFilter = z.infer<typeof bookFilterSchema>;

export const DEFAULT_BOOK_FILTER: BookFilter = bookFilterSchema.parse({});

/** A saved view (03 §9.2): filters plus the visible columns and density. */
export const bookViewStateSchema = bookFilterSchema.extend({
  columns: z.array(z.enum(BOOK_COLUMNS)).max(BOOK_COLUMNS.length),
  density: z.enum(DENSITIES),
});

export type BookViewState = z.infer<typeof bookViewStateSchema>;

function list(value: string | string[] | undefined): string[] {
  const text = Array.isArray(value) ? value.join(",") : (value ?? "");
  return text === "" ? [] : text.split(",").slice(0, 50);
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The book's query string → a filter. Unknown or malformed parameters fall
 * back to their defaults one by one, so a hand-edited URL still opens the book.
 */
export function parseBookSearchParams(params: Record<string, string | string[] | undefined>): BookFilter {
  const status = single(params.status);
  const windowText = single(params.window);
  const pick = <K extends keyof BookFilter>(key: K, value: unknown): BookFilter[K] => {
    const parsed = bookFilterSchema.shape[key].safeParse(value);
    return (parsed.success ? parsed.data : DEFAULT_BOOK_FILTER[key]) as BookFilter[K];
  };
  return {
    q: pick("q", single(params.q) ?? ""),
    insurer: pick("insurer", list(params.insurer)),
    advisor: pick("advisor", list(params.advisor)),
    product: pick("product", list(params.product)),
    status: status === "all" ? null : pick("status", status ?? "active"),
    window: windowText === undefined ? null : pick("window", Number(windowText)),
    sort: pick("sort", single(params.sort) ?? "updated"),
    dir: pick("dir", single(params.dir) ?? "desc"),
  };
}

/** The inverse of `parseBookSearchParams`: only what differs from the defaults. */
export function bookSearchParams(filter: BookFilter): URLSearchParams {
  const params = new URLSearchParams();
  const entries: [string, string, boolean][] = [
    ["q", filter.q, filter.q !== ""],
    ["insurer", filter.insurer.join(","), filter.insurer.length > 0],
    ["advisor", filter.advisor.join(","), filter.advisor.length > 0],
    ["product", filter.product.join(","), filter.product.length > 0],
    ["status", filter.status ?? "all", filter.status !== "active"],
    ["window", String(filter.window), filter.window !== null],
    ["sort", filter.sort, filter.sort !== "updated"],
    ["dir", filter.dir, filter.dir !== "desc"],
  ];
  for (const [key, value, differs] of entries) {
    if (differs) {
      params.set(key, value);
    }
  }
  return params;
}

/** Load the next keyset page (the cursor is signed by the server). */
export const bookPageInputSchema = z.object({
  filter: bookFilterSchema,
  cursor: z.string().min(1).max(600),
});

const isoDay = z.string().refine(isIsoDay, "date_invalid");

/** Premium in haléře: more than CZK 0 and below the database's limit. */
export const premiumMinorSchema = z.int("premium_invalid").min(1, "premium_positive").max(99_999_999_999, "premium_too_large");

const clientChoice = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("existing"), clientId: z.uuid("client_required") }),
  z.object({ mode: z.literal("new"), client: clientFieldsSchema }),
]);

/**
 * The policy form (US-31, 04-screens §7). Cross-field rules, each reported on
 * the field the user has to change:
 * - the policy starts on or before the current period starts;
 * - the period ends after it starts;
 * - a fixed term has an end after the start;
 * - an ended policy has an end reason and date.
 */
export const policyInputSchema = z
  .object({
    insurerId: z.uuid("insurer_required"),
    policyNumber: z.string().trim().min(1, "number_required").max(60, "number_too_long"),
    productLine: z.enum(PRODUCT_LINES),
    termKind: z.enum(TERM_KINDS),
    paymentFrequency: z.enum(PAYMENT_FREQUENCIES),
    startDate: isoDay,
    currentPeriodStart: isoDay,
    currentPeriodEnd: isoDay,
    endDate: isoDay.nullable(),
    status: z.enum(POLICY_STATUSES),
    endReason: z.enum(END_REASONS).nullable(),
    premiumAnnualMinor: premiumMinorSchema,
    vehicleCount: z.int().min(1).max(500),
    advisorId: z.uuid("advisor_required"),
    note: z
      .string()
      .trim()
      .max(500)
      .transform((value) => (value === "" ? null : value))
      .nullable(),
    client: clientChoice,
  })
  .superRefine((policy, ctx) => {
    if (policy.startDate > policy.currentPeriodStart) {
      ctx.addIssue({ code: "custom", path: ["startDate"], message: "start_after_period" });
    }
    if (policy.currentPeriodEnd <= policy.currentPeriodStart) {
      ctx.addIssue({ code: "custom", path: ["currentPeriodEnd"], message: "period_end_before_start" });
    }
    if (policy.termKind === "fixed" && policy.status === "active" && (policy.endDate === null || policy.endDate <= policy.startDate)) {
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "term_end_required" });
    }
    if (policy.status === "ended" && (policy.endReason === null || policy.endDate === null)) {
      ctx.addIssue({ code: "custom", path: [policy.endReason === null ? "endReason" : "endDate"], message: "ended_needs_reason" });
    }
    if (policy.status === "active" && policy.endReason !== null) {
      ctx.addIssue({ code: "custom", path: ["endReason"], message: "active_has_reason" });
    }
  });

export type PolicyInput = z.infer<typeof policyInputSchema>;

export const updatePolicyInputSchema = z.object({
  id: z.uuid(),
  version: z.int().min(1),
  policy: policyInputSchema,
});

/** Inline edit of one cell (03 §9.2): premium or advisor, against the version the user saw. */
export const inlineEditSchema = z.discriminatedUnion("field", [
  z.object({ id: z.uuid(), version: z.int().min(1), field: z.literal("premium"), premiumAnnualMinor: premiumMinorSchema }),
  z.object({ id: z.uuid(), version: z.int().min(1), field: z.literal("advisor"), advisorId: z.uuid() }),
]);

export type InlineEdit = z.infer<typeof inlineEditSchema>;

/** Bulk "assign advisor" (managers, architecture §9.2): one statement for up to 1,000 policies. */
export const bulkAssignSchema = z.object({
  policyIds: z.array(z.uuid()).min(1).max(BULK_MAX),
  advisorId: z.uuid(),
});

export const saveBookViewSchema = z.object({
  name: z.string().trim().min(1).max(60),
  isShared: z.boolean(),
  state: bookViewStateSchema,
});

export const viewIdSchema = z.object({ viewId: z.uuid() });

/**
 * The shape of a policy number: letters → `A`, digits → `9`, the rest kept
 * (`LP-0012345` → `AA-9999999`). The form warns when a number's shape differs
 * from the insurer's usual one (04-screens §7, a warning, never blocking).
 */
export function numberShape(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[A-Z]/g, "A")
    .replace(/[0-9]/g, "9");
}
