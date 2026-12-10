import { z } from "@/shared/zod";

import { isoMonthSchema } from "@/features/imports/schemas";

/**
 * Contracts of the ledger (architecture §9.2, ADR 0010): closing a period,
 * adjustments, advisor splits, the payouts view and the payout export.
 */

/** 100 million CZK in haléře: far above any single correction, far below 2^53. */
export const MAX_ADJUSTMENT_MINOR = 10_000_000_000;
export const MAX_REASON = 500;

export const closePeriodInput = z.strictObject({
  orgId: z.uuid(),
  periodId: z.uuid(),
  expectedVersion: z.int().min(1),
  writeOffOpen: z.boolean(),
});

export const createAdjustmentInput = z.strictObject({
  orgId: z.uuid(),
  periodId: z.uuid(),
  advisorId: z.uuid(),
  amountMinor: z
    .int()
    .min(-MAX_ADJUSTMENT_MINOR)
    .max(MAX_ADJUSTMENT_MINOR)
    .refine((value) => value !== 0, "zero"),
  reason: z.string().trim().min(3).max(MAX_REASON),
  referencesSnapshotId: z.uuid().optional(),
});

export const addSplitInput = z.strictObject({
  orgId: z.uuid(),
  advisorId: z.uuid(),
  splitBp: z.int().min(0).max(10_000),
  /** The split applies from the first day of this month. */
  effectiveFrom: isoMonthSchema,
});

export const payoutsQuery = z.object({
  advisor: z.uuid().optional(),
  month: isoMonthSchema.optional(),
});
export type PayoutsQuery = z.infer<typeof payoutsQuery>;

export const payoutExportParams = z.object({ orgId: z.uuid(), periodId: z.uuid() });
