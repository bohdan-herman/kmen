/**
 * Queue and cron entry points of the Worker (ADR 0011), wired in worker.ts.
 *
 * worker.ts is bundled by Wrangler outside Next.js; wrangler.jsonc aliases
 * `server-only` to an empty module for that bundle (it is server code by
 * definition), so the job modules share the data layer with the routes.
 */
import { createDb } from "../db/create";
import { log } from "../log";
import { consumeBatch, type JobHandlers, type QueueBatch } from "./consumer";
import { parseJobEnv } from "./env";
import { runScheduledTasks, type Schedule } from "./scheduled";

/** Builds the queue handler with the job handlers of the features (the composition root is worker.ts). */
export function createQueueHandler(handlers: JobHandlers): (batch: QueueBatch, env: unknown) => Promise<void> {
  return async (batch, rawEnv) => {
    const env = parseJobEnv(rawEnv);
    await consumeBatch(batch, { db: createDb(env.HYPERDRIVE.connectionString), env, handlers });
  };
}

/**
 * Builds the cron handler: the tasks of the schedule that fired, in order.
 * An unknown schedule is logged and ignored. Fails the invocation when any
 * task failed, after all of them ran.
 */
export function createScheduledHandler(schedule: Schedule): (controller: { readonly cron: string; readonly scheduledTime: number }, env: unknown) => Promise<void> {
  return async (controller, rawEnv) => {
    log.info("cron.tick", { cron: controller.cron });
    const tasks = schedule[controller.cron];
    if (tasks === undefined || tasks.length === 0) {
      return;
    }
    const env = parseJobEnv(rawEnv);
    const db = createDb(env.HYPERDRIVE.connectionString);
    const failed = await runScheduledTasks(tasks, { cron: controller.cron, db, env, now: new Date(controller.scheduledTime) });
    if (failed.length > 0) {
      throw new Error(`Scheduled tasks failed: ${failed.join(", ")}`);
    }
  };
}
