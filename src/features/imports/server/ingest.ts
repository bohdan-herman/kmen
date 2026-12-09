import "server-only";

import { matchJobKey } from "@/features/matching/schemas";
import {
  CHUNK_SIZE,
  chunkBodySchema,
  chunkIdempotencyKey,
  chunkIndexSchema,
  createImportInput,
  type LineIdentity,
  lineContentHash,
  type NormalisedRow,
} from "@/features/imports/schemas";
import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { ImportStatus, JobStatus } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { type JobMessage, type JobProgress, jobProgressSchema } from "@/server/jobs/messages";
import { enqueueJob } from "@/server/jobs/runs";
import { expectedDbError, fail, type FieldErrors, ok, type Result } from "@/server/errors";
import { type NormalizationRule, policyKey } from "@/shared/policy-key";

/**
 * The ingest API (ADR 0008, architecture §7.2): create an import, receive
 * its rows in idempotent chunks, complete it when every chunk and every
 * haléř is accounted for. The browser's rows are never trusted (T-IN-01):
 * each one is parsed again with the shared schema, its policy key is
 * recomputed with the insurer's rules, its line number must sit exactly in
 * its chunk, and the totals are summed from the stored lines.
 */

async function guarded<T>(work: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await work();
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}

function isManager(member: MemberContext): boolean {
  return member.role !== "advisor";
}

/** Imports that still accept chunks. */
const RECEIVING: readonly ImportStatus[] = ["created", "receiving"];

export interface ImportCreatedDto {
  importId: string;
  status: ImportStatus;
  /** Chunks the server already holds: a reloaded page resumes after them. */
  receivedChunks: number[];
}

async function receivedChunks(tx: Tx, importId: string): Promise<number[]> {
  const chunks = await tx.importChunk.findMany({ where: { importId }, select: { chunkIndex: true }, orderBy: { chunkIndex: "asc" } });
  return chunks.map((chunk) => chunk.chunkIndex);
}

async function periodClosed(tx: Tx, orgId: string, period: Date): Promise<boolean> {
  const row = await tx.period.findFirst({ where: { orgId, month: period }, select: { status: true } });
  return row?.status === "closed";
}

/**
 * `POST /api/imports`. Retries with the same idempotency key return the same
 * import; a second import of a file that already has one resolves to it
 * (US-11). Template and file must belong to the same insurer.
 */
export async function createImport(db: Db, member: MemberContext, raw: unknown): Promise<Result<ImportCreatedDto>> {
  const parsed = createImportInput.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const input = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<ImportCreatedDto>> => {
      const select = { id: true, status: true } as const;
      const existing =
        (await tx.statementImport.findFirst({ where: { orgId: member.orgId, idempotencyKey: input.idempotencyKey }, select })) ??
        (await tx.statementImport.findFirst({
          where: { orgId: member.orgId, fileId: input.fileId, status: { notIn: ["discarded", "failed"] } },
          select,
          orderBy: { createdAt: "desc" },
        }));
      if (existing !== null) {
        return ok({ importId: existing.id, status: existing.status, receivedChunks: await receivedChunks(tx, existing.id) });
      }
      const file = await tx.statementFile.findFirst({
        where: { id: input.fileId, orgId: member.orgId, status: { not: "discarded" } },
        select: { insurerId: true, period: true, insurer: { select: { rulesVersion: true } } },
      });
      if (file === null) {
        return fail("NOT_FOUND");
      }
      if (input.mappingTemplateId !== null) {
        const template = await tx.mappingTemplate.findFirst({
          where: { id: input.mappingTemplateId, orgId: member.orgId, insurerId: file.insurerId },
          select: { id: true },
        });
        if (template === null) {
          return fail("VALIDATION", { mappingTemplateId: ["foreign_template"] });
        }
      }
      if (await periodClosed(tx, member.orgId, file.period)) {
        return fail("PERIOD_CLOSED");
      }
      const created = await tx.statementImport.create({
        data: {
          orgId: member.orgId,
          insurerId: file.insurerId,
          fileId: input.fileId,
          period: file.period,
          mappingTemplateId: input.mappingTemplateId,
          rulesVersion: file.insurer.rulesVersion,
          encoding: input.encoding,
          declaredRowCount: input.declaredRowCount,
          declaredChunkCount: input.declaredChunkCount,
          declaredAmountMinor: BigInt(input.declaredAmountMinor),
          skippedRowCount: input.skippedRowCount,
          idempotencyKey: input.idempotencyKey,
          createdById: member.userId,
        },
        select,
      });
      await recordAudit(tx, member, {
        action: "import.create",
        subjectType: "statement_import",
        subjectId: created.id,
        detail: { rows: input.declaredRowCount, chunks: input.declaredChunkCount },
      });
      return ok({ importId: created.id, status: created.status, receivedChunks: [] });
    }),
  );
}

export interface ChunkReceiptDto {
  received: number;
  /** The chunk was already stored; nothing changed. */
  duplicate: boolean;
}

export interface ChunkRequest {
  importId: string;
  index: unknown;
  idempotencyKey: string | null;
  /** SHA-256 of the exact request body, computed by the route. */
  bodySha256: string;
  body: unknown;
}

const MAX_FIELD_ERRORS = 20;

function issuesToFieldErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues.slice(0, MAX_FIELD_ERRORS)) {
    const key = issue.path.map(String).join(".") || "body";
    (errors[key] ??= []).push(issue.message);
  }
  return errors;
}

function identityOf(row: NormalisedRow): LineIdentity {
  return {
    kind: row.kind,
    lineDate: row.lineDate ?? null,
    amountMinor: row.amountMinor,
    premiumBaseMinor: row.premiumBaseMinor ?? null,
    vehicleRef: row.vehicleRef ?? null,
    monthsInForce: row.monthsInForce ?? null,
  };
}

/** Line numbers of chunk `index` must be exactly `index·2000 + 1 …` in order, and the chunk full unless it is the last. */
function lineNumberErrors(rows: readonly NormalisedRow[], index: number, declaredRowCount: number): FieldErrors | null {
  const first = index * CHUNK_SIZE + 1;
  const expected = Math.min(CHUNK_SIZE, declaredRowCount - index * CHUNK_SIZE);
  if (rows.length !== expected) {
    return { rows: ["count"] };
  }
  const wrong = rows.findIndex((row, offset) => row.lineNo !== first + offset);
  return wrong === -1 ? null : { [`rows.${wrong}.lineNo`]: ["out_of_range"] };
}

/**
 * `PUT /api/imports/{id}/chunks/{n}`. Replaying a chunk with the same body
 * any number of times answers the same and changes nothing; a different
 * body for a stored chunk is refused (CHUNK_MISMATCH). Lines go in with
 * `ON CONFLICT (import_id, line_no) DO NOTHING`; the receipt in
 * `import_chunks` and the counters move in the same transaction, under the
 * import's row lock.
 */
export async function ingestChunk(db: Db, member: MemberContext, request: ChunkRequest): Promise<Result<ChunkReceiptDto>> {
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  const index = chunkIndexSchema.safeParse(request.index);
  if (!index.success) {
    return fail("VALIDATION", { index: ["out_of_range"] });
  }
  if (request.idempotencyKey !== chunkIdempotencyKey(request.importId, index.data, request.bodySha256)) {
    return fail("VALIDATION", { "Idempotency-Key": ["mismatch"] });
  }
  const body = chunkBodySchema.safeParse(request.body);
  if (!body.success) {
    return fail("VALIDATION", issuesToFieldErrors(body.error.issues));
  }
  const rows = body.data.rows;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<ChunkReceiptDto>> => {
      const [locked] = await tx.$queryRaw<{ status: ImportStatus; declared_row_count: number; declared_chunk_count: number; insurer_id: string; period: Date }[]>`
        SELECT status, declared_row_count, declared_chunk_count, insurer_id, period
        FROM public.statement_imports
        WHERE id = ${request.importId}::uuid AND org_id = ${member.orgId}::uuid
        FOR UPDATE`;
      if (locked === undefined) {
        return fail("NOT_FOUND");
      }
      const receipt = await tx.importChunk.findFirst({
        where: { importId: request.importId, chunkIndex: index.data },
        select: { sha256: true, rowCount: true },
      });
      if (receipt !== null) {
        return receipt.sha256 === request.bodySha256 ? ok({ received: receipt.rowCount, duplicate: true }) : fail("CHUNK_MISMATCH");
      }
      if (!RECEIVING.includes(locked.status)) {
        return fail("CONFLICT");
      }
      if (index.data >= locked.declared_chunk_count) {
        return fail("VALIDATION", { index: ["out_of_range"] });
      }
      const lineErrors = lineNumberErrors(rows, index.data, locked.declared_row_count);
      if (lineErrors !== null) {
        return fail("VALIDATION", lineErrors);
      }

      const rules: NormalizationRule[] = await tx.normalizationRule.findMany({
        where: { orgId: member.orgId, insurerId: locked.insurer_id, active: true },
        select: { op: true, arg: true },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      });
      const keys = rows.map((row) => policyKey(row.policyNumberRaw, rules));
      const emptyKey = keys.findIndex((key) => key === "");
      if (emptyKey !== -1) {
        return fail("VALIDATION", { [`rows.${emptyKey}.policyNumberRaw`]: ["no_policy_key"] });
      }
      const hashes = await Promise.all(rows.map((row, offset) => lineContentHash(identityOf(row), keys[offset] ?? "")));
      const amountMinor = rows.reduce((total, row) => total + row.amountMinor, 0);

      await tx.statementLine.createMany({
        data: rows.map((row, offset) => ({
          orgId: member.orgId,
          importId: request.importId,
          insurerId: locked.insurer_id,
          period: locked.period,
          lineNo: row.lineNo,
          kind: row.kind,
          policyNumberRaw: row.policyNumberRaw,
          policyKey: keys[offset] ?? "",
          clientNameRaw: row.clientNameRaw ?? null,
          productRaw: row.productRaw ?? null,
          vehicleRef: row.vehicleRef ?? null,
          lineDate: row.lineDate === undefined ? null : new Date(`${row.lineDate}T00:00:00.000Z`),
          premiumBaseMinor: row.premiumBaseMinor === undefined ? null : BigInt(row.premiumBaseMinor),
          amountMinor: BigInt(row.amountMinor),
          monthsInForce: row.monthsInForce ?? null,
          contentHash: hashes[offset] ?? "",
          raw: row.raw,
        })),
        skipDuplicates: true,
      });
      await tx.importChunk.createMany({
        data: [
          {
            importId: request.importId,
            chunkIndex: index.data,
            orgId: member.orgId,
            rowCount: rows.length,
            amountMinor: BigInt(amountMinor),
            sha256: request.bodySha256,
          },
        ],
      });
      await tx.statementImport.update({
        where: { id: request.importId },
        data: { status: "receiving", receivedRowCount: { increment: rows.length }, amountTotalMinor: { increment: BigInt(amountMinor) } },
        select: { id: true },
      });
      return ok({ received: rows.length, duplicate: false });
    }),
  );
}

export type CompleteOutcome =
  | { status: "accepted"; jobId: string; message: JobMessage | null; rowCount: number; amountTotalMinor: number }
  | { status: "missing_chunks"; missingChunks: number[] }
  | { status: "totals_mismatch"; declared: { rowCount: number; amountMinor: number }; received: { rowCount: number; amountMinor: number } };

/** Imports whose lines are complete; complete() only (re)queues their matching job. */
const COMPLETE: readonly ImportStatus[] = ["received", "matching", "ready"];

/**
 * Records the matching job of a complete import in the caller's transaction
 * (ADR 0009: `match:{importId}:{rulesVersion}`). A dead job is revived: a
 * second `complete` is how the user retries a failed matching run.
 */
async function queueMatching(tx: Tx, member: MemberContext, importId: string, rulesVersion: number): Promise<{ jobId: string; message: JobMessage | null }> {
  const job = await enqueueJob(tx, member, {
    type: "match_import",
    idempotencyKey: matchJobKey(importId, rulesVersion),
    payload: { importId },
    subjectId: importId,
    revive: true,
  });
  return { jobId: job.jobId, message: job.message };
}

/**
 * `POST /api/imports/{id}/complete`, under the import's row lock. Every
 * declared chunk must be there; the row count and amount sum are taken from
 * the stored lines, not from counters or the client. A mismatch fails the
 * import and removes its lines, so a retry starts clean. A complete import
 * moves to `matching` and its matching job is recorded; the route sends the
 * returned message after the commit and answers `202 { jobId }` (ADR 0011).
 * Calling it again is safe: it returns the same job.
 */
export async function completeImport(db: Db, member: MemberContext, importId: string): Promise<Result<CompleteOutcome>> {
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<CompleteOutcome>> => {
      const [locked] = await tx.$queryRaw<
        { status: ImportStatus; declared_row_count: number; declared_chunk_count: number; declared_amount_minor: bigint; rules_version: number }[]
      >`
        SELECT status, declared_row_count, declared_chunk_count, declared_amount_minor, rules_version
        FROM public.statement_imports
        WHERE id = ${importId}::uuid AND org_id = ${member.orgId}::uuid
        FOR UPDATE`;
      if (locked === undefined) {
        return fail("NOT_FOUND");
      }
      const totals = await tx.statementLine.aggregate({ where: { importId }, _count: { _all: true }, _sum: { amountMinor: true } });
      const received = { rowCount: totals._count._all, amountMinor: Number(totals._sum.amountMinor ?? 0n) };
      if (COMPLETE.includes(locked.status)) {
        if (locked.status === "received") {
          await tx.statementImport.update({ where: { id: importId }, data: { status: "matching" }, select: { id: true } });
        }
        const job = await queueMatching(tx, member, importId, locked.rules_version);
        return ok({ status: "accepted", ...job, rowCount: received.rowCount, amountTotalMinor: received.amountMinor });
      }
      if (!RECEIVING.includes(locked.status)) {
        return fail("CONFLICT");
      }
      const have = new Set(await receivedChunks(tx, importId));
      const missingChunks = Array.from({ length: locked.declared_chunk_count }, (_, index) => index).filter((index) => !have.has(index));
      if (missingChunks.length > 0) {
        return ok({ status: "missing_chunks", missingChunks });
      }
      const declared = { rowCount: locked.declared_row_count, amountMinor: Number(locked.declared_amount_minor) };
      if (declared.rowCount !== received.rowCount || declared.amountMinor !== received.amountMinor) {
        await tx.statementLine.deleteMany({ where: { importId } });
        await tx.statementImport.update({ where: { id: importId }, data: { status: "failed" }, select: { id: true } });
        await recordAudit(tx, member, { action: "import.totals_mismatch", subjectType: "statement_import", subjectId: importId });
        return ok({ status: "totals_mismatch", declared, received });
      }
      await tx.statementImport.update({ where: { id: importId }, data: { status: "matching", completedAt: new Date() }, select: { id: true } });
      await recordAudit(tx, member, {
        action: "import.complete",
        subjectType: "statement_import",
        subjectId: importId,
        detail: { rows: received.rowCount, chunks: locked.declared_chunk_count },
      });
      const job = await queueMatching(tx, member, importId, locked.rules_version);
      return ok({ status: "accepted", ...job, rowCount: received.rowCount, amountTotalMinor: received.amountMinor });
    }),
  );
}

export interface ImportJobDto {
  jobId: string;
  status: JobStatus;
  /** `{ step, of }` while matching ("Párování · krok 6 z 8"); null before the first heartbeat. */
  progress: JobProgress | null;
}

export interface ImportSummaryDto {
  totalLines: number;
  matchedCount: number;
  exceptionCount: number;
  /** Distinct inbox groups of the open exceptions (the workbench counts groups across imports). */
  groupKeys: string[];
}

export interface ImportStatusDto {
  importId: string;
  status: ImportStatus;
  receivedChunks: number[];
  declaredChunkCount: number;
  declaredRowCount: number;
  receivedRowCount: number;
  skippedRowCount: number;
  amountTotalMinor: number;
  /** The latest matching job of the import, once `complete` was called. */
  job: ImportJobDto | null;
  /** Set when the import is `ready`. */
  summary: ImportSummaryDto | null;
  /** Changes whenever anything above changes; the route sends it as the ETag. */
  version: string;
}

/** `GET /api/imports/{id}`: progress for polling and for resuming after a reload. */
export async function getImportStatus(db: Db, member: MemberContext, importId: string): Promise<Result<ImportStatusDto>> {
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx) => {
    const row = await tx.statementImport.findFirst({
      where: { id: importId, orgId: member.orgId },
      select: {
        status: true,
        declaredChunkCount: true,
        declaredRowCount: true,
        receivedRowCount: true,
        skippedRowCount: true,
        amountTotalMinor: true,
        matchedCount: true,
        exceptionCount: true,
        updatedAt: true,
      },
    });
    if (row === null) {
      return fail("NOT_FOUND");
    }
    const chunks = await receivedChunks(tx, importId);
    const job = await tx.jobRun.findFirst({
      where: { orgId: member.orgId, subjectId: importId, type: "match_import" },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, progress: true, attempts: true, heartbeatAt: true },
    });
    const groups =
      row.status === "ready"
        ? await tx.exception.findMany({ where: { importId, status: "open" }, distinct: ["groupKey"], select: { groupKey: true }, orderBy: { groupKey: "asc" } })
        : [];
    const progress = job === null ? null : jobProgressSchema.safeParse(job.progress);
    const jobDto: ImportJobDto | null =
      job === null ? null : { jobId: job.id, status: job.status, progress: progress?.success === true ? progress.data : null };
    const summary: ImportSummaryDto | null =
      row.status === "ready"
        ? { totalLines: row.receivedRowCount, matchedCount: row.matchedCount, exceptionCount: row.exceptionCount, groupKeys: groups.map((group) => group.groupKey) }
        : null;
    const jobVersion = job === null ? "none" : `${job.status}-${job.attempts}-${jobDto?.progress?.step ?? 0}-${job.heartbeatAt?.getTime().toString(36) ?? ""}`;
    return ok({
      importId,
      status: row.status,
      receivedChunks: chunks,
      declaredChunkCount: row.declaredChunkCount,
      declaredRowCount: row.declaredRowCount,
      receivedRowCount: row.receivedRowCount,
      skippedRowCount: row.skippedRowCount,
      amountTotalMinor: Number(row.amountTotalMinor),
      job: jobDto,
      summary,
      version: `${row.updatedAt.getTime().toString(36)}-${row.status}-${chunks.length}-${jobVersion}`,
    });
  });
}
