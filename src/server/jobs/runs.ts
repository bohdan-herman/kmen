import "server-only";

import type { Db } from "../db/create";
import type { JobStatus, Prisma } from "../db/generated/client";
import { type Tx, type UserContext, withUserTx } from "../db/tx";
import { type JobMessage, type JobProgress, type JobType, MAX_DELIVERIES } from "./messages";

/**
 * `job_runs`: idempotency and status of queued work (ADR 0011). Every
 * function acts through `withUserTx` as the job's actor, so RLS applies to
 * jobs exactly as to the request that queued them.
 *
 * Lifecycle: queued → running → succeeded, or → failed (the queue retries
 * with backoff) → … → dead (out of deliveries, or a permanent error).
 * A running job heartbeats; one silent for longer than STALE_RUNNING_SECONDS
 * lost its Worker and may be claimed again.
 */

/** Handlers heartbeat at every step (≤ 50 s apart); two silent minutes mean the Worker is gone. */
export const STALE_RUNNING_SECONDS = 120;

/** Jobs queued or running without a heartbeat for this long are sent again by Cron. */
export const STALE_SWEEP_INTERVAL = "10 minutes";

export interface JobContext {
  userId: string;
  orgId: string;
}

export interface NewJob {
  type: JobType;
  /** e.g. `match:{importId}:{rulesVersion}`; a second enqueue with the same key is the same job. */
  idempotencyKey: string;
  /** Ids only (ADR 0011). */
  payload: Prisma.InputJsonObject;
  /** The import or insurer the job works on. */
  subjectId?: string;
  /** Put a dead job with this key back in the queue (the user retries). */
  revive?: boolean;
}

export interface EnqueuedJob {
  jobId: string;
  status: JobStatus;
  /** To send after the caller's transaction commits; null when nothing needs sending. */
  message: JobMessage | null;
}

/**
 * Records a job in the caller's transaction. Returns the message to send
 * once the transaction has committed (`sendJob`): sending inside it could
 * deliver a job whose row then rolls back.
 */
export async function enqueueJob(tx: Tx, ctx: JobContext, job: NewJob): Promise<EnqueuedJob> {
  await tx.jobRun.createMany({
    data: [
      {
        orgId: ctx.orgId,
        type: job.type,
        idempotencyKey: job.idempotencyKey,
        actorUserId: ctx.userId,
        payload: job.payload,
        subjectId: job.subjectId ?? null,
      },
    ],
    skipDuplicates: true,
  });
  const row = await tx.jobRun.findFirst({
    where: { idempotencyKey: job.idempotencyKey, orgId: ctx.orgId },
    select: { id: true, status: true, type: true, actorUserId: true },
  });
  if (row === null) {
    // The key exists but is not visible: another organisation's job. Keys embed tenant ids, so this is a bug.
    throw new Error("job idempotency key collision");
  }
  let status = row.status;
  if (status === "dead" && job.revive === true) {
    await tx.jobRun.update({
      where: { id: row.id },
      data: { status: "queued", attempts: 0, lastError: null, finishedAt: null, heartbeatAt: null },
      select: { id: true },
    });
    status = "queued";
  }
  const message: JobMessage | null =
    status === "queued" ? { jobId: row.id, type: row.type, orgId: ctx.orgId, actorUserId: row.actorUserId } : null;
  return { jobId: row.id, status, message };
}

export interface ClaimedJob {
  type: JobType;
  payload: unknown;
  attempts: number;
}

function jobCtx(message: Pick<JobMessage, "jobId" | "orgId" | "actorUserId">): UserContext {
  return { userId: message.actorUserId, orgId: message.orgId, requestId: `job:${message.jobId}` };
}

/**
 * Claims a job for this delivery, or returns null: a running (and alive) or
 * finished job is acknowledged without work, so a redelivered message is a
 * no-op (ADR 0011, T-JOB-02).
 */
export async function claimJob(db: Db, message: JobMessage): Promise<ClaimedJob | null> {
  const rows = await withUserTx(db, jobCtx(message), (tx) =>
    tx.$queryRaw<ClaimedJob[]>`
      UPDATE public.job_runs
      SET status = 'running',
          attempts = attempts + 1,
          started_at = coalesce(started_at, now()),
          heartbeat_at = now(),
          last_error = NULL
      WHERE id = ${message.jobId}::uuid
        AND org_id = ${message.orgId}::uuid
        AND (status IN ('queued', 'failed')
             OR (status = 'running' AND heartbeat_at < now() - make_interval(secs => ${STALE_RUNNING_SECONDS})))
      RETURNING type::text AS type, payload, attempts`,
  );
  return rows[0] ?? null;
}

/** Heartbeat with the current step, in its own short transaction so pollers see it while the job's work is uncommitted. */
export async function reportProgress(db: Db, message: JobMessage, progress: JobProgress): Promise<void> {
  await withUserTx(db, jobCtx(message), (tx) =>
    tx.jobRun.updateMany({ where: { id: message.jobId, status: "running" }, data: { progress, heartbeatAt: new Date() } }),
  );
}

export async function finishJob(db: Db, message: JobMessage, result?: Prisma.InputJsonObject): Promise<void> {
  await withUserTx(db, jobCtx(message), (tx) =>
    tx.jobRun.updateMany({
      where: { id: message.jobId, status: "running" },
      data: { status: "succeeded", finishedAt: new Date(), heartbeatAt: new Date(), ...(result === undefined ? {} : { progress: result }) },
    }),
  );
}

/** A failed attempt; the queue delivers the message again later. `code` is a sanitised error code, never a message. */
export async function failJob(db: Db, message: JobMessage, code: string): Promise<void> {
  await withUserTx(db, jobCtx(message), (tx) =>
    tx.jobRun.updateMany({ where: { id: message.jobId, status: "running" }, data: { status: "failed", lastError: code } }),
  );
}

/** No more attempts: a permanent error, or the message reached the dead-letter queue. */
export async function markJobDead(db: Db, message: JobMessage, code: string): Promise<void> {
  await withUserTx(db, jobCtx(message), (tx) =>
    tx.jobRun.updateMany({
      where: { id: message.jobId, status: { not: "succeeded" } },
      data: { status: "dead", lastError: code, finishedAt: new Date() },
    }),
  );
}

export interface StaleJob {
  job_id: string;
  org_id: string;
  actor_user_id: string;
  job_type: JobType;
}

/** Ids of jobs whose heartbeat stopped (read by the login role through a definer function that returns ids only). */
export async function listStaleJobs(db: Db): Promise<StaleJob[]> {
  return db.$queryRaw<StaleJob[]>`
    SELECT job_id, org_id, actor_user_id, job_type::text AS job_type
    FROM app.maintenance_stale_jobs(${STALE_SWEEP_INTERVAL}::interval)`;
}

/**
 * Puts one stale job back in the queue as its actor, or buries it when it
 * has used all its deliveries. Returns the message to send, or null.
 */
export async function requeueStaleJob(db: Db, stale: StaleJob): Promise<JobMessage | null> {
  const message: JobMessage = { jobId: stale.job_id, type: stale.job_type, orgId: stale.org_id, actorUserId: stale.actor_user_id };
  return withUserTx(db, jobCtx(message), async (tx) => {
    const rows = await tx.$queryRaw<{ attempts: number }[]>`
      UPDATE public.job_runs
      SET status = CASE WHEN attempts >= ${MAX_DELIVERIES} THEN 'dead'::public.job_status ELSE 'queued'::public.job_status END,
          last_error = CASE WHEN attempts >= ${MAX_DELIVERIES} THEN 'stale' ELSE last_error END,
          finished_at = CASE WHEN attempts >= ${MAX_DELIVERIES} THEN now() ELSE finished_at END,
          heartbeat_at = now()
      WHERE id = ${message.jobId}::uuid
        AND status IN ('queued', 'running')
        AND coalesce(heartbeat_at, created_at) < now() - ${STALE_SWEEP_INTERVAL}::interval
      RETURNING attempts`;
    const row = rows[0];
    return row !== undefined && row.attempts < MAX_DELIVERIES ? message : null;
  });
}
