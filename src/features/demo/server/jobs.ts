import "server-only";

import { closePeriod } from "@/features/ledger/server/close";
import { clawbackCapMonths } from "@/features/legal/server/rules";
import type { MemberContext, UserContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { JOB_TX_LIMITS, type Tx, withUserTx } from "@/server/db/tx";
import { type JobRun, PermanentJobError } from "@/server/jobs/consumer";
import type { JobMessage } from "@/server/jobs/messages";
import { sendJob } from "@/server/jobs/producer";
import { enqueueJob } from "@/server/jobs/runs";
import { type IsoMonth, monthStart } from "@/shared/period";

import { type SeedSandboxPayload, seedJobKey, seedSandboxPayloadSchema } from "../schemas";
import { DEMO_SEED, DEMO_SIZES, type DemoSize } from "../seed/brokerage";
import { buildDemo, type Demo, statementLinesFor } from "../seed/demo";
import { INSURERS } from "../seed/insurers";
import { renderStatement } from "../seed/statements";
import { insertBook } from "./book";
import { type DemoInsurer, importDemoStatement, markSample, storeDemoStatement } from "./statements";

/**
 * `seed_sandbox` (roadmap M3.7): generates the demo brokerage in the job's
 * organisation through the real services — the book (the full one for the
 * shared demo, the reduced one for a sandbox), then the history months'
 * statements imported and matched like a broker's uploads, then the
 * waiting month's eleven files stored in R2 as samples, then the history
 * months closed into payout snapshots (docs/04 §3). One stage per
 * delivery; each stage queues the next in its transaction and sends it after
 * the commit (the stale-job sweep re-sends a lost one).
 */

/** A sandbox gets the reduced brokerage (docs/04 §5); the shared demo and anything else the full one. */
export function demoSizeOf(orgKind: MemberContext["orgKind"]): DemoSize {
  return orgKind === "sandbox" ? "sandbox" : "demo";
}

/** Book, the history months, the waiting month, closing the history. */
export function seedStages(size: DemoSize): number {
  return DEMO_SIZES[size].historyMonths + 3;
}

/** Records the first stage; the caller sends the returned message after its commit. */
export async function queueDemoSeed(tx: Tx, ctx: UserContext & { orgId: string }, anchor: string): Promise<{ jobId: string; message: JobMessage | null }> {
  return queueStage(tx, ctx, { stage: "book", anchor });
}

async function queueStage(tx: Tx, ctx: UserContext & { orgId: string }, payload: SeedSandboxPayload): Promise<{ jobId: string; message: JobMessage | null }> {
  const job = await enqueueJob(tx, ctx, { type: "seed_sandbox", idempotencyKey: seedJobKey(ctx.orgId, payload), payload, subjectId: ctx.orgId });
  return { jobId: job.jobId, message: job.message };
}

/** The job's actor as a member: the ingestion services authorise managers only. */
async function actorMember(db: Db, ctx: UserContext & { orgId: string }, requestId: string): Promise<MemberContext> {
  const membership = await withUserTx(db, ctx, (tx) =>
    tx.membership.findFirst({
      where: { orgId: ctx.orgId, userId: ctx.userId },
      select: { id: true, role: true, advisorId: true, org: { select: { name: true, kind: true } } },
    }),
  );
  if (membership === null || membership.role === "advisor") {
    throw new PermanentJobError("seed_actor_not_manager");
  }
  return {
    userId: ctx.userId,
    requestId,
    orgId: ctx.orgId,
    orgName: membership.org.name,
    orgKind: membership.org.kind,
    role: membership.role,
    advisorId: membership.advisorId,
    membershipId: membership.id,
  };
}

async function demoFor(db: Db, member: MemberContext, anchor: string): Promise<Demo> {
  const cap = await withUserTx(db, member, (tx) => clawbackCapMonths(tx, `${anchor}-01`));
  if (cap === null) {
    throw new PermanentJobError("seed_no_clawback_rule");
  }
  return buildDemo({ seed: DEMO_SEED, size: demoSizeOf(member.orgKind), anchor, zdpzCapMonths: cap });
}

async function demoInsurers(db: Db, ctx: UserContext & { orgId: string }): Promise<Map<string, DemoInsurer>> {
  const rows = await withUserTx(db, ctx, (tx) =>
    tx.insurer.findMany({
      where: { orgId: ctx.orgId, shortCode: { in: INSURERS.map((insurer) => insurer.code) } },
      select: { id: true, shortCode: true, mappingTemplates: { where: { isDefault: true }, select: { id: true, spec: true }, take: 1 } },
    }),
  );
  const insurers = new Map<string, DemoInsurer>();
  for (const row of rows) {
    const template = row.mappingTemplates[0];
    if (template !== undefined) {
      insurers.set(row.shortCode, { insurerId: row.id, templateId: template.id, spec: template.spec });
    }
  }
  if (insurers.size !== INSURERS.length) {
    throw new PermanentJobError("seed_book_missing");
  }
  return insurers;
}

function nextStage(demo: Demo, payload: SeedSandboxPayload): SeedSandboxPayload | null {
  const { anchor } = demo.book.options;
  const { history } = demo.book;
  if (payload.stage === "book") {
    return { stage: "month", anchor, month: history[0] ?? anchor };
  }
  if (payload.stage === "month") {
    const next = history[history.indexOf(payload.month) + 1];
    return next === undefined ? { stage: "waiting", anchor } : { stage: "month", anchor, month: next };
  }
  return payload.stage === "waiting" ? { stage: "close", anchor } : null;
}

function stageNumber(demo: Demo, payload: SeedSandboxPayload): number {
  const stages = seedStages(demo.book.options.size);
  if (payload.stage === "book") {
    return 1;
  }
  if (payload.stage === "month") {
    return demo.book.history.indexOf(payload.month) + 2;
  }
  return payload.stage === "waiting" ? stages - 1 : stages;
}

/**
 * Closes the history months oldest first, writing off what the generator
 * left open (docs/04 §3: history is reconciled). Months still being matched
 * throw a retryable error: the queue redelivers with backoff until the
 * matching jobs the month stages queued are done. Closed months are skipped,
 * so a redelivery continues where the last one stopped.
 */
async function closeHistory(db: Db, member: MemberContext, history: readonly string[]): Promise<void> {
  for (const month of history) {
    const period = await withUserTx(db, member, (tx) =>
      tx.period.findFirst({ where: { orgId: member.orgId, month: new Date(`${month}-01T00:00:00.000Z`) }, select: { id: true, status: true, version: true } }),
    );
    // No period: nothing of the month was imported, so there is nothing to close.
    if (period === null || period.status === "closed") {
      continue;
    }
    const closed = await closePeriod(db, member, { orgId: member.orgId, periodId: period.id, expectedVersion: period.version, writeOffOpen: true }, JOB_TX_LIMITS);
    if (!closed.ok) {
      // Matching still running (or a concurrent change): retry the stage later.
      throw new Error(`seed_close_${closed.code.toLowerCase()}`);
    }
  }
}

export async function runSeedSandboxJob(run: JobRun): Promise<{ step: number; of: number }> {
  const parsed = seedSandboxPayloadSchema.safeParse(run.payload);
  if (!parsed.success) {
    throw new PermanentJobError("invalid_payload");
  }
  const payload = parsed.data;
  const member = await actorMember(run.db, run.ctx, run.jobId);
  const demo = await demoFor(run.db, member, payload.anchor);
  const stages = seedStages(demo.book.options.size);
  if (payload.stage === "month" && !demo.book.history.includes(payload.month)) {
    throw new PermanentJobError("invalid_payload");
  }
  const step = stageNumber(demo, payload);
  await run.progress({ step, of: stages });

  if (payload.stage === "book") {
    await withUserTx(run.db, member, (tx) => insertBook(tx, member, demo.book), JOB_TX_LIMITS);
  } else if (payload.stage === "close") {
    await closeHistory(run.db, member, demo.book.history);
  } else {
    const insurers = await demoInsurers(run.db, run.ctx);
    const month = payload.stage === "month" ? payload.month : payload.anchor;
    if (payload.stage === "waiting") {
      // The waiting month is the open period the overview shows before anything is imported.
      await withUserTx(run.db, member, (tx) => tx.period.createMany({ data: [{ orgId: member.orgId, month: monthStart(payload.anchor as IsoMonth) }], skipDuplicates: true }));
    }
    for (const [index, { code }] of INSURERS.entries()) {
      const insurer = insurers.get(code);
      if (insurer === undefined) {
        throw new PermanentJobError("seed_book_missing");
      }
      const fixture = renderStatement(code, month, statementLinesFor(demo, code, month));
      if (payload.stage === "month") {
        await sendJob(run.env.JOBS, await importDemoStatement(run.db, run.env.STATEMENTS, member, insurer, month, fixture));
      } else {
        const { fileId } = await storeDemoStatement(run.db, run.env.STATEMENTS, member, insurer, month, fixture);
        await markSample(run.db, member, fileId);
      }
      await run.progress({ step, of: stages, done: index + 1, total: INSURERS.length });
    }
  }

  const next = nextStage(demo, payload);
  if (next !== null) {
    const queued = await withUserTx(run.db, run.ctx, (tx) => queueStage(tx, run.ctx, next));
    await sendJob(run.env.JOBS, queued.message);
  }
  return { step, of: stages };
}
