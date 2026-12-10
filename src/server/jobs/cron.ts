import "server-only";

import type { Db } from "../db/create";
import { errorFields, log } from "../log";
import { jobHealth } from "./maintenance";
import { type JobQueue, sendJob } from "./producer";
import { listStaleJobs, requeueStaleJob } from "./runs";
import type { ScheduledTask } from "./scheduled";

/**
 * The server-level daily tasks (ADR 0011, `15 1 * * *`); the features add
 * theirs in worker.ts. Discovery reads ids only through the
 * `app.maintenance_*()` functions; every write happens under RLS.
 */

/**
 * Jobs that stopped heartbeating — a lost send, a Worker that died mid-run —
 * go back to the queue as their actor.
 */
export async function sweepStaleJobs(db: Db, queue: JobQueue): Promise<{ requeued: number; failed: number }> {
  const stale = await listStaleJobs(db);
  let requeued = 0;
  let failed = 0;
  for (const job of stale) {
    try {
      const message = await requeueStaleJob(db, job);
      await sendJob(queue, message);
      requeued += message === null ? 0 : 1;
    } catch (error) {
      failed += 1;
      log.error("cron.requeue_failed", { jobId: job.job_id, orgId: job.org_id, ...errorFields(error) });
    }
  }
  return { requeued, failed };
}

export const staleJobsTask: ScheduledTask = {
  name: "stale_jobs",
  async run({ db, env }) {
    const { requeued, failed } = await sweepStaleJobs(db, env.JOBS);
    if (failed > 0) {
      throw new Error(`stale jobs: ${failed} could not be re-sent`);
    }
    return requeued;
  },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The daily self-check (architecture §12 alerts): jobs that died in the last
 * day (the dead-letter consumer marks them) or have been stuck for an hour
 * log an ERROR that Workers Logs alerting can pick up. Counts only.
 */
export const selfCheckTask: ScheduledTask = {
  name: "self_check",
  async run({ db, now, cron }) {
    const health = await jobHealth(db, new Date(now.getTime() - DAY_MS));
    if (health.deadJobs > 0) {
      log.error("cron.self_check.dead_jobs", { cron, count: health.deadJobs });
    }
    if (health.stuckJobs > 0) {
      log.error("cron.self_check.stuck_jobs", { cron, count: health.stuckJobs });
    }
    return health.deadJobs + health.stuckJobs;
  },
};
