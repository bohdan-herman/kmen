import { z } from "@/shared/zod";

import { isoMonthSchema } from "@/features/imports/schemas";

/**
 * Contracts of the exceptions inbox (04-screens §6, architecture §9.2). Bulk
 * inputs are capped at 1,000 items (03 §19); resolutions carry each row's
 * version so a concurrent change comes back as a conflict, not an overwrite.
 */

export const EXCEPTION_KINDS = ["missing_payment", "amount_mismatch", "unexpected_clawback", "unknown_policy", "suggested_match", "duplicate_line"] as const;
export type InboxExceptionKind = (typeof EXCEPTION_KINDS)[number];

/** What the `e` menu offers; "matched" happens through confirming or matching a policy instead. */
export const RESOLUTIONS = ["accepted_difference", "claim_raised", "written_off", "not_an_issue"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export const MAX_BULK = 1_000;
export const MAX_NOTE = 500;

export const inboxQuery = z.object({
  period: isoMonthSchema.optional(),
  insurer: z.uuid().optional(),
  kind: z.enum(EXCEPTION_KINDS).optional(),
  advisor: z.uuid().optional(),
  assignee: z.union([z.literal("me"), z.literal("none"), z.uuid()]).optional(),
  q: z.string().trim().min(1).max(80).optional(),
  snoozed: z.literal("1").optional(),
});
export type InboxQuery = z.infer<typeof inboxQuery>;

/** "Show all N": the next page of one group under the same filters. */
export const groupPageInput = inboxQuery.extend({
  orgId: z.uuid(),
  period: isoMonthSchema,
  groupKey: z.string().min(1).max(200),
  after: z.uuid(),
});

const versionedItem = z.strictObject({ id: z.uuid(), version: z.int().min(1) });

export const resolveInput = z.strictObject({
  orgId: z.uuid(),
  items: z.array(versionedItem).min(1).max(MAX_BULK),
  resolution: z.enum(RESOLUTIONS),
  note: z.string().trim().max(MAX_NOTE).optional(),
});
export type ResolveInput = z.infer<typeof resolveInput>;

export const reopenInput = z.strictObject({
  orgId: z.uuid(),
  items: z.array(versionedItem).min(1).max(MAX_BULK),
});

export const assignInput = z.strictObject({
  orgId: z.uuid(),
  ids: z.array(z.uuid()).min(1).max(MAX_BULK),
  /** A member's user id, or null to unassign. */
  assigneeId: z.uuid().nullable(),
});

export const snoozeInput = z.strictObject({
  orgId: z.uuid(),
  ids: z.array(z.uuid()).min(1).max(MAX_BULK),
  /** `YYYY-MM-DD`, or null to wake up. */
  until: z.iso.date().nullable(),
});

export const confirmInput = z.strictObject({
  orgId: z.uuid(),
  ids: z.array(z.uuid()).min(1).max(MAX_BULK),
});

export const manualMatchInput = z.strictObject({
  orgId: z.uuid(),
  exceptionId: z.uuid(),
  policyId: z.uuid(),
});

/**
 * "Make it a rule" under the inbox's period and filters: the server counts
 * the group the way the inbox showed it (QA-11). Without a period, the
 * group's latest month with open rows.
 */
export const createRuleInput = z.strictObject({
  ...inboxQuery.shape,
  orgId: z.uuid(),
  groupKey: z.string().min(1).max(200),
  /** The count the manager saw in the preview; the server answers CONFLICT if the group changed since. */
  expectedCount: z.int().min(1).max(100_000),
});

export const policySearchInput = z.strictObject({
  orgId: z.uuid(),
  insurerId: z.uuid(),
  q: z.string().trim().min(2).max(60),
});

export const exceptionIdInput = z.strictObject({ orgId: z.uuid(), id: z.uuid() });

export const claimExportQuery = z.strictObject({
  orgId: z.uuid(),
  insurerId: z.uuid(),
  period: isoMonthSchema,
});
