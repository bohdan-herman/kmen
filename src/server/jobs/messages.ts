import { z } from "zod";

import type { JobType as DbJobType } from "../db/generated/enums";

/**
 * Queue messages (ADR 0011): ids only, never row data — messages are capped
 * at 128 KB and queue logs must not hold personal data. The job's type and
 * payload are read back from `job_runs` under RLS; the message only says
 * which job to claim and as whom.
 *
 * No `server-only` import: worker.ts bundles this module outside Next.js.
 */

export const JOB_TYPES = ["match_import", "rematch_insurer", "seed_sandbox", "reset_demo", "delete_org_files"] as const satisfies readonly DbJobType[];
export type JobType = (typeof JOB_TYPES)[number];

export const jobMessageSchema = z.strictObject({
  jobId: z.uuid(),
  type: z.enum(JOB_TYPES),
  orgId: z.uuid(),
  actorUserId: z.uuid(),
});

export type JobMessage = z.infer<typeof jobMessageSchema>;

/** What a running job reports for the UI, e.g. `{ step: 6, of: 8 }` while matching. */
export const jobProgressSchema = z.strictObject({
  step: z.int().min(0),
  of: z.int().min(1),
  done: z.int().min(0).optional(),
  total: z.int().min(0).optional(),
});

export type JobProgress = z.infer<typeof jobProgressSchema>;

/** Queue retries (wrangler.jsonc `max_retries: 5`): six deliveries in all, then the dead-letter queue. */
export const MAX_DELIVERIES = 6;

/** Exponential backoff between deliveries: 30 s, 60 s, 120 s … capped at 15 minutes. */
export function retryDelaySeconds(attempts: number): number {
  return Math.min(30 * 2 ** Math.max(attempts - 1, 0), 900);
}
