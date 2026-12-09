import "server-only";

import type { Db } from "../db/create";
import { errorFields, log } from "../log";
import { type JobQueue, sendJob } from "./producer";
import { listStaleJobs, requeueStaleJob } from "./runs";

/**
 * Daily maintenance (ADR 0011, `15 1 * * *`): jobs that stopped
 * heartbeating — a lost send, a Worker that died mid-run — go back to the
 * queue as their actor. Discovery reads ids only through
 * `app.maintenance_stale_jobs()`; every write happens under RLS. Policy
 * roll-over, file clean-up and the demo reset join this in M7.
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
