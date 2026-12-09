/**
 * Queue and cron entry points of the Worker (ADR 0011), wired in worker.ts.
 *
 * worker.ts is bundled by Wrangler outside Next.js; wrangler.jsonc aliases
 * `server-only` to an empty module for that bundle (it is server code by
 * definition), so the job modules share the data layer with the routes.
 */
import { createDb } from "../db/create";
import { errorFields, log } from "../log";
import { consumeBatch, type JobHandlers, type QueueBatch } from "./consumer";
import { sweepStaleJobs } from "./cron";
import { parseJobEnv } from "./env";

/** The daily maintenance trigger (wrangler.jsonc `triggers.crons`). */
export const DAILY_MAINTENANCE_CRON = "15 1 * * *";

/** Builds the queue handler with the job handlers of the features (the composition root is worker.ts). */
export function createQueueHandler(handlers: JobHandlers): (batch: QueueBatch, env: unknown) => Promise<void> {
  return async (batch, rawEnv) => {
    const env = parseJobEnv(rawEnv);
    await consumeBatch(batch, { db: createDb(env.HYPERDRIVE.connectionString), env, handlers });
  };
}

/** Cron: the stale-job sweep runs daily; the other schedules arrive with M7 (roll-over, demo reset). */
export async function handleScheduled(controller: { readonly cron: string }, rawEnv: unknown): Promise<void> {
  log.info("cron.tick", { cron: controller.cron });
  if (controller.cron !== DAILY_MAINTENANCE_CRON) {
    return;
  }
  const env = parseJobEnv(rawEnv);
  try {
    const { requeued, failed } = await sweepStaleJobs(createDb(env.HYPERDRIVE.connectionString), env.JOBS);
    log.info("cron.stale_jobs", { cron: controller.cron, count: requeued, ...(failed > 0 ? { code: `failed_${failed}` } : {}) });
  } catch (error) {
    log.error("cron.stale_jobs_failed", { cron: controller.cron, ...errorFields(error) });
    throw error;
  }
}
