/**
 * Queue and cron entry points of the Worker (ADR 0011), wired in worker.ts.
 *
 * No `server-only` import: worker.ts is bundled by Wrangler outside Next.js.
 */
import { log } from "../log";

/** The parts of a queue batch these handlers use. */
export interface RetryableBatch {
  readonly messages: readonly unknown[];
  retryAll(): void;
}

/**
 * Job routing arrives with the first job type in M3. Until then nothing sends
 * messages; any that arrive are retried and end in the dead-letter queue
 * instead of being acknowledged unprocessed.
 */
export function handleQueueBatch(batch: RetryableBatch): void {
  log.warn("queue.unhandled_batch", { count: batch.messages.length });
  batch.retryAll();
}

/** Cron work lands in M3 (stale jobs) and M7 (roll-over, demo reset). */
export function handleScheduled(controller: { readonly cron: string }): void {
  log.info("cron.tick", { cron: controller.cron });
}
