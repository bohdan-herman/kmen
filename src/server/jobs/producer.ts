import type { JobMessage } from "./messages";

/** The part of the `JOBS` Queue binding producers use; tests pass a fake. */
export type JobQueue = Pick<Queue<JobMessage>, "send">;

/**
 * Sends a job's message after the transaction that recorded it has
 * committed (ADR 0011): a lost send leaves the job `queued`, and the
 * stale-job sweep sends it again; a duplicate send is harmless because the
 * consumer claims each job once.
 */
export async function sendJob(queue: JobQueue, message: JobMessage | null): Promise<void> {
  if (message !== null) {
    await queue.send(message, { contentType: "json" });
  }
}
