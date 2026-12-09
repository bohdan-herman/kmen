import { z } from "zod";

import { isoMonthSchema } from "@/features/imports/schemas";

/**
 * The `seed_sandbox` job (roadmap M3.7) runs in stages, one queue message
 * each, so no delivery comes near the Worker's CPU limit: the book, then
 * each of the twelve history months, then the waiting month's sample files,
 * then closing the history months into payout snapshots. Every stage queues
 * the next one in its own transaction.
 */
export const seedSandboxPayloadSchema = z.discriminatedUnion("stage", [
  z.strictObject({ stage: z.literal("book"), anchor: isoMonthSchema }),
  z.strictObject({ stage: z.literal("month"), anchor: isoMonthSchema, month: isoMonthSchema }),
  z.strictObject({ stage: z.literal("waiting"), anchor: isoMonthSchema }),
  z.strictObject({ stage: z.literal("close"), anchor: isoMonthSchema }),
]);

export type SeedSandboxPayload = z.infer<typeof seedSandboxPayloadSchema>;

/** Book, twelve history months, waiting month, closing the history. */
export const SEED_STAGES = 15;

export function seedJobKey(orgId: string, payload: SeedSandboxPayload): string {
  return `seed:${orgId}:${payload.anchor}:${payload.stage === "month" ? payload.month : payload.stage}`;
}
