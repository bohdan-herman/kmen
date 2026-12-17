import "server-only";

import { JOB_TX_LIMITS, withUserTx } from "@/server/db/tx";
import { type JobRun, PermanentJobError } from "@/server/jobs/consumer";

import { MATCH_STEPS, matchImportPayloadSchema, rematchInsurerPayloadSchema } from "../schemas";
import { matchImport } from "./match-import";

/**
 * Queue handlers of the matching feature (ADR 0009, ADR 0011), registered in
 * worker.ts. Each statement import is matched in its own transaction as the
 * job's actor; a failure rolls that import back and the queue retries.
 */

/** `match_import`: queued when an import completes (`POST /api/imports/{id}/complete`). */
export async function runMatchImportJob(run: JobRun): Promise<{ step: number; of: number; done: number; total: number }> {
  const payload = matchImportPayloadSchema.safeParse(run.payload);
  if (!payload.success) {
    throw new PermanentJobError("invalid_payload");
  }
  const summary = await withUserTx(
    run.db,
    run.ctx,
    (tx) => matchImport(tx, run.ctx.orgId, payload.data.importId, (step) => run.progress({ step, of: MATCH_STEPS })),
    JOB_TX_LIMITS,
  );
  return { step: MATCH_STEPS, of: MATCH_STEPS, done: summary.matched, total: summary.totalLines };
}

/**
 * `rematch_insurer`: queued when the insurer's normalisation rules change.
 * Re-matches every ready import of the insurer in an open period with the
 * new keys; a newer rules version makes this run obsolete (its own job
 * follows).
 */
export async function runRematchInsurerJob(run: JobRun): Promise<{ step: number; of: number; done: number; total: number }> {
  const payload = rematchInsurerPayloadSchema.safeParse(run.payload);
  if (!payload.success) {
    throw new PermanentJobError("invalid_payload");
  }
  const { insurerId, rulesVersion } = payload.data;
  const imports = await withUserTx(run.db, run.ctx, async (tx) => {
    const insurer = await tx.insurer.findFirst({ where: { id: insurerId, orgId: run.ctx.orgId }, select: { rulesVersion: true } });
    if (insurer === null) {
      throw new PermanentJobError("insurer_not_found");
    }
    if (insurer.rulesVersion !== rulesVersion) {
      return [];
    }
    return tx.$queryRaw<{ id: string }[]>`
      SELECT i.id
      FROM public.statement_imports i
      LEFT JOIN public.periods p ON p.org_id = i.org_id AND p.month = i.period
      WHERE i.org_id = ${run.ctx.orgId}::uuid AND i.insurer_id = ${insurerId}::uuid AND i.status = 'ready'
        AND (p.status IS NULL OR p.status <> 'closed')
      ORDER BY i.created_at`;
  });
  for (const [index, item] of imports.entries()) {
    await run.progress({ step: 1, of: 1, done: index, total: imports.length });
    await withUserTx(run.db, run.ctx, (tx) => matchImport(tx, run.ctx.orgId, item.id, () => Promise.resolve()), JOB_TX_LIMITS);
  }
  return { step: 1, of: 1, done: imports.length, total: imports.length };
}
