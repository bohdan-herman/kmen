import "server-only";

import type { Db } from "../db/create";
import { errorFields, log } from "../log";
import type { JobEnv } from "./env";

/**
 * Cron Triggers (ADR 0011, wrangler.jsonc `triggers.crons`, UTC). The Worker
 * entry maps each schedule to its tasks; features contribute tasks, so this
 * module knows none of them. Tasks run one after another, each on its own:
 * one failing task is logged and does not stop the others, and the
 * invocation still ends as failed so Workers Logs shows it.
 */

/** Policy roll-over, stale jobs, discarded files, expired invitations and sessions, self-check. */
export const DAILY_MAINTENANCE_CRON = "15 1 * * *";
/** Demo reset, expired sandboxes and files of deleted organisations. */
export const NIGHTLY_DEMO_CRON = "30 1 * * *";

export interface ScheduledRun {
  readonly cron: string;
  readonly db: Db;
  readonly env: JobEnv;
  /** The trigger's time; tasks compute "today" from it, never from the clock. */
  readonly now: Date;
}

export interface ScheduledTask {
  /** Short machine name (`[a-z_]+`), part of the log event: `cron.<name>`. */
  readonly name: string;
  /** Returns how many things it handled (logged as `count`). */
  run(run: ScheduledRun): Promise<number>;
}

export type Schedule = Readonly<Record<string, readonly ScheduledTask[]>>;

/** Runs the tasks in order; returns the names of those that failed. */
export async function runScheduledTasks(tasks: readonly ScheduledTask[], run: ScheduledRun): Promise<string[]> {
  const failed: string[] = [];
  for (const task of tasks) {
    const started = Date.now();
    try {
      const count = await task.run(run);
      log.info(`cron.${task.name}`, { cron: run.cron, count, durationMs: Date.now() - started });
    } catch (error) {
      failed.push(task.name);
      log.error(`cron.${task.name}.failed`, { cron: run.cron, durationMs: Date.now() - started, ...errorFields(error) });
    }
  }
  return failed;
}

/**
 * Runs `work` for every item, each on its own: a failure is logged with the
 * organisation and the rest continue; afterwards the task fails if any item
 * did. Returns the sum of what the items handled.
 */
export async function forEachOrg<T extends { org_id: string }>(task: string, items: readonly T[], work: (item: T) => Promise<number>): Promise<number> {
  let handled = 0;
  let failed = 0;
  for (const item of items) {
    try {
      handled += await work(item);
    } catch (error) {
      failed += 1;
      log.error(`cron.${task}.org_failed`, { orgId: item.org_id, ...errorFields(error) });
    }
  }
  if (failed > 0) {
    throw new Error(`${task}: ${failed} of ${items.length} organisations failed`);
  }
  return handled;
}
