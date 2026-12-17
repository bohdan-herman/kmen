import "server-only";

import type { Db } from "../db/create";
import type { Prisma } from "../db/generated/client";
import type { UserContext } from "../db/tx";
import { errorFields, log } from "../log";
import type { JobEnv } from "./env";
import { jobMessageSchema, type JobProgress, type JobType, retryDelaySeconds } from "./messages";
import { claimJob, failJob, finishJob, markJobDead, reportProgress } from "./runs";

/**
 * The queue consumer router (ADR 0011): claim → run the handler for the
 * job's type as its actor → finish, or record the failure and let the queue
 * redeliver with exponential backoff. Handlers are injected by the Worker
 * entry (worker.ts), which keeps this module free of feature code.
 */

/** What a handler gets: its job, the actor's RLS context and the bindings jobs use. */
export interface JobRun {
  readonly jobId: string;
  readonly type: JobType;
  /** From `job_runs`, unvalidated: each handler parses its own payload with zod. */
  readonly payload: unknown;
  /** The job's actor in the job's organisation — pass it to `withUserTx`. */
  readonly ctx: UserContext & { orgId: string };
  readonly db: Db;
  readonly env: JobEnv;
  /** Heartbeat with the current step (visible to the polling UI). */
  progress(progress: JobProgress): Promise<void>;
}

/** A handler may return a small summary (counts, ids) stored as the job's final progress. */
export type JobHandler = (run: JobRun) => Promise<Prisma.InputJsonObject | void>;
export type JobHandlers = Partial<Record<JobType, JobHandler>>;

/**
 * An error that another delivery cannot fix (the import was discarded, the
 * payload is invalid): the job is marked dead at once instead of retried.
 * `code` is a short machine code; it is stored and logged, so never data.
 */
export class PermanentJobError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "PermanentJobError";
  }
}

/** The subset of a Cloudflare queue message the router uses. */
export interface QueueMessage {
  readonly body: unknown;
  /** 1 on the first delivery. */
  readonly attempts: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatch {
  readonly queue: string;
  readonly messages: readonly QueueMessage[];
}

export interface ConsumerDeps {
  db: Db;
  env: JobEnv;
  handlers: JobHandlers;
}

const CODE = /^[a-z0-9_.-]{1,40}$/i;

/** A short code for `job_runs.last_error` — the error's own code or class, never its message. */
function failureCode(error: unknown): string {
  const fields = errorFields(error);
  const code = String(fields.sqlState ?? fields.code ?? fields.errorName ?? "error");
  return CODE.test(code) ? code : "error";
}

async function runMessage(message: QueueMessage, deps: ConsumerDeps): Promise<void> {
  const parsed = jobMessageSchema.safeParse(message.body);
  if (!parsed.success) {
    // Only our own Worker sends; a malformed message cannot become valid on redelivery.
    log.error("job.malformed_message", { count: message.attempts });
    message.ack();
    return;
  }
  const job = parsed.data;
  const fields = { jobId: job.jobId, orgId: job.orgId, jobType: job.type };
  const claimed = await claimJob(deps.db, job);
  if (claimed === null) {
    log.info("job.skipped", fields);
    message.ack();
    return;
  }
  const handler = deps.handlers[claimed.type];
  if (handler === undefined) {
    await markJobDead(deps.db, job, "no_handler");
    log.error("job.no_handler", fields);
    message.ack();
    return;
  }
  const started = Date.now();
  try {
    const result = await handler({
      jobId: job.jobId,
      type: claimed.type,
      payload: claimed.payload,
      ctx: { userId: job.actorUserId, orgId: job.orgId, requestId: `job:${job.jobId}` },
      db: deps.db,
      env: deps.env,
      progress: (progress) => reportProgress(deps.db, job, progress),
    });
    await finishJob(deps.db, job, result ?? undefined);
    log.info("job.succeeded", { ...fields, durationMs: Date.now() - started, count: claimed.attempts });
    message.ack();
  } catch (error) {
    if (error instanceof PermanentJobError) {
      await markJobDead(deps.db, job, error.code);
      log.error("job.dead", { ...fields, code: error.code });
      message.ack();
      return;
    }
    const code = failureCode(error);
    await failJob(deps.db, job, code);
    log.warn("job.failed", { ...fields, ...errorFields(error), durationMs: Date.now() - started, count: message.attempts });
    message.retry({ delaySeconds: retryDelaySeconds(message.attempts) });
  }
}

/**
 * Messages that used up their deliveries land here (wrangler.jsonc
 * `dead_letter_queue`): the job is marked dead for the UI and the daily
 * self-check, then acknowledged.
 */
async function buryMessage(message: QueueMessage, db: Db): Promise<void> {
  const parsed = jobMessageSchema.safeParse(message.body);
  if (parsed.success) {
    await markJobDead(db, parsed.data, "retries_exhausted");
    log.error("job.dead_letter", { jobId: parsed.data.jobId, orgId: parsed.data.orgId, jobType: parsed.data.type });
  } else {
    log.error("job.dead_letter_malformed");
  }
  message.ack();
}

export function isDeadLetterQueue(queue: string): boolean {
  return queue.endsWith("-dlq");
}

/**
 * One batch (≤ 5 messages, wrangler.jsonc). Messages run one after another:
 * each is a transaction of seconds, and parallel matching of one insurer's
 * imports would only wait on each other's row locks. A failure to reach the
 * database at all retries that message, not the batch.
 */
export async function consumeBatch(batch: QueueBatch, deps: ConsumerDeps): Promise<void> {
  const dead = isDeadLetterQueue(batch.queue);
  for (const message of batch.messages) {
    try {
      await (dead ? buryMessage(message, deps.db) : runMessage(message, deps));
    } catch (error) {
      log.error("job.consumer_error", { ...errorFields(error), count: message.attempts });
      message.retry({ delaySeconds: retryDelaySeconds(message.attempts) });
    }
  }
}

