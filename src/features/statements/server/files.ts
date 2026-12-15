import "server-only";

import { MAX_FILE_BYTES, registerStatementInput } from "@/features/imports/schemas";
import { matchImport } from "@/features/matching/server/match-import";
import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { JOB_TX_LIMITS, type Tx, withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { getStatement, putStatement, STATEMENT_CONTENT_TYPES, statementKey, type StatementStore } from "@/server/storage/statement-store";
import { sniff } from "@/shared/file-sniff";
import { type IsoMonth, monthStart } from "@/shared/period";
import { sha256Hex } from "@/shared/sha256";

import { discardStatementInput } from "../schemas";

/** Statement files are the managers' business: advisors get 404 like strangers (04-screens §3). */
function isManager(member: MemberContext): boolean {
  return member.role !== "advisor";
}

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

export interface RegisteredFileDto {
  fileId: string;
  status: "uploading" | "stored";
  /** The same bytes were uploaded before: no upload needed, and the UI says when. */
  alreadyStored: boolean;
  /** Set when the bytes are already known (04-screens §4 "duplicate file"). */
  duplicate: { uploadedAt: string; importId: string | null } | null;
}

/**
 * `POST /api/statements`: registers a file before its bytes are sent
 * (architecture §7.2). The same bytes in the same organisation resolve to
 * the existing row; a file discarded earlier is brought back for the new
 * upload.
 */
export async function registerStatement(db: Db, member: MemberContext, raw: unknown): Promise<Result<RegisteredFileDto>> {
  const parsed = registerStatementInput.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  const input = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<RegisteredFileDto>> => {
      const insurer = await tx.insurer.findFirst({ where: { id: input.insurerId, orgId: member.orgId, active: true }, select: { id: true } });
      if (insurer === null) {
        return fail("NOT_FOUND");
      }
      const existing = await tx.statementFile.findFirst({
        where: { orgId: member.orgId, sha256: input.sha256 },
        select: {
          id: true,
          status: true,
          createdAt: true,
          imports: { where: { status: { notIn: ["discarded", "failed"] } }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 1 },
        },
      });
      const period = monthStart(input.period as IsoMonth);
      if (existing !== null && existing.status !== "discarded") {
        return ok({
          fileId: existing.id,
          status: existing.status,
          alreadyStored: existing.status === "stored",
          duplicate: existing.status === "stored" ? { uploadedAt: existing.createdAt.toISOString(), importId: existing.imports[0]?.id ?? null } : null,
        });
      }
      const fileId = existing?.id ?? crypto.randomUUID();
      const data = {
        insurerId: input.insurerId,
        period,
        status: "uploading" as const,
        originalName: input.originalName,
        fileKind: input.fileKind,
        contentType: STATEMENT_CONTENT_TYPES[input.fileKind],
        sizeBytes: input.sizeBytes,
        r2Key: statementKey(member.orgId, fileId, input.sha256, input.fileKind),
        uploadedById: member.userId,
        // A revived file's old bytes may have been purged; the upload stores them again.
        purgedAt: null,
      };
      if (existing === null) {
        await tx.statementFile.create({ data: { id: fileId, orgId: member.orgId, sha256: input.sha256, ...data }, select: { id: true } });
      } else {
        await tx.statementFile.update({ where: { id: fileId }, data, select: { id: true } });
      }
      return ok({ fileId, status: "uploading", alreadyStored: false, duplicate: null });
    }),
  );
}

/**
 * `PUT /api/statements/{fileId}/content`: the original bytes (≤ 15 MiB,
 * already read by the route). Checked against the registration — size, type
 * by magic bytes (never by name), SHA-256 — then written to R2, which checks
 * the hash once more (T-FILE-02). Repeating a finished upload is a no-op.
 */
export async function storeStatementContent(
  db: Db,
  store: StatementStore,
  member: MemberContext,
  fileId: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Result<{ status: "stored" }>> {
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return fail("PAYLOAD_TOO_LARGE");
  }
  const file = await withUserTx(db, member, (tx) =>
    tx.statementFile.findFirst({
      where: { id: fileId, orgId: member.orgId },
      select: { status: true, sizeBytes: true, sha256: true, fileKind: true, r2Key: true },
    }),
  );
  if (file === null || file.status === "discarded") {
    return fail("NOT_FOUND");
  }
  if (file.status === "stored") {
    return ok({ status: "stored" });
  }
  if (bytes.byteLength !== file.sizeBytes) {
    return fail("VALIDATION", { sizeBytes: ["mismatch"] });
  }
  if (sniff(bytes) !== file.fileKind) {
    return fail("UNSUPPORTED_FILE");
  }
  if ((await sha256Hex(bytes)) !== file.sha256) {
    return fail("HASH_MISMATCH");
  }
  await putStatement(store, file.r2Key, bytes, file.fileKind, file.sha256);
  return guarded(() =>
    withUserTx(db, member, async (tx) => {
      await tx.statementFile.update({ where: { id: fileId }, data: { status: "stored" }, select: { id: true } });
      await recordAudit(tx, member, { action: "statement.upload", subjectType: "statement_file", subjectId: fileId, detail: { kind: file.fileKind } });
      return ok({ status: "stored" as const });
    }),
  );
}

export interface StatementDownload {
  body: ReadableStream;
  size: number;
  fileName: string;
  contentType: string;
}

/**
 * `GET /api/files/{fileId}`: the stored original, after the RLS read that
 * proves the caller manages its organisation (T-FILE-01). Downloads are
 * audited: an original lists every advisor's commissions.
 */
export async function openStatementDownload(db: Db, store: StatementStore, member: MemberContext, fileId: string): Promise<Result<StatementDownload>> {
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  const file = await withUserTx(db, member, async (tx) => {
    const row = await tx.statementFile.findFirst({
      where: { id: fileId, orgId: member.orgId, status: "stored" },
      select: { originalName: true, fileKind: true, r2Key: true },
    });
    if (row !== null) {
      await recordAudit(tx, member, { action: "statement.download", subjectType: "statement_file", subjectId: fileId });
    }
    return row;
  });
  if (file === null) {
    return fail("NOT_FOUND");
  }
  const object = await getStatement(store, file.r2Key);
  if (object === null) {
    return fail("NOT_FOUND");
  }
  return ok({ body: object.body, size: object.size, fileName: file.originalName, contentType: STATEMENT_CONTENT_TYPES[file.fileKind] });
}

/**
 * Discards a file uploaded by mistake: its imports are marked discarded and
 * their lines deleted in one transaction, with every exception matching drew
 * from them — the line-level ones go with their lines, and the import-level
 * ones (missing payments) would otherwise stay open and block the period
 * close (QA-52). Other imports whose lines were flagged as duplicates of the
 * discarded lines are matched again in the same transaction, oldest first,
 * so their lines pay their policies or show as missing instead of repeating
 * nothing (QA-53); hence the job's time limits. The R2 object is removed by
 * the action right after (SEC-26). A closed period refuses (PERIOD_CLOSED).
 */
export async function discardStatement(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const parsed = discardStatementInput.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { fileId } = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<null>> => {
      const file = await tx.statementFile.findFirst({ where: { id: fileId, orgId: member.orgId, status: { not: "discarded" } }, select: { id: true } });
      if (file === null) {
        return fail("NOT_FOUND");
      }
      const imports = await tx.statementImport.findMany({ where: { fileId, orgId: member.orgId }, select: { id: true } });
      const importIds = imports.map((row) => row.id);
      await tx.exception.deleteMany({ where: { orgId: member.orgId, importId: { in: importIds } } });
      await tx.statementLine.deleteMany({ where: { orgId: member.orgId, importId: { in: importIds } } });
      const dependants = await importsRepeating(tx, member.orgId, importIds);
      await tx.statementLine.deleteMany({ where: { orgId: member.orgId, importId: { in: importIds } } });
      await tx.statementImport.updateMany({ where: { id: { in: importIds } }, data: { status: "discarded" } });
      await tx.statementFile.update({ where: { id: fileId }, data: { status: "discarded" }, select: { id: true } });
      for (const importId of dependants) {
        await matchImport(tx, member.orgId, importId, () => Promise.resolve());
      }
      await recordAudit(tx, member, { action: "statement.discard", subjectType: "statement_file", subjectId: fileId, detail: { imports: importIds.length } });
      return ok(null);
    }, JOB_TX_LIMITS),
  );
}

/** Matched imports of open months with lines flagged as duplicates of the given imports' lines, oldest first. */
async function importsRepeating(tx: Tx, orgId: string, importIds: string[]): Promise<string[]> {
  if (importIds.length === 0) {
    return [];
  }
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT i.id::text AS id
    FROM public.statement_imports i
    WHERE i.org_id = ${orgId}::uuid AND i.status IN ('matching', 'ready') AND i.id <> ALL(${importIds}::uuid[])
      -- A closed month is final (ADR 0010); its lines are not re-matched.
      AND NOT EXISTS (SELECT 1 FROM public.periods p WHERE p.org_id = i.org_id AND p.month = i.period AND p.status = 'closed')
      AND EXISTS (SELECT 1 FROM public.statement_lines l
                  WHERE l.import_id = i.id AND l.match_status = 'ignored'
                    AND l.match_reason ->> 'step' = 'duplicate'
                    AND (l.match_reason ->> 'duplicateOfImportId')::uuid = ANY(${importIds}::uuid[]))
    ORDER BY i.created_at, i.id`;
  return rows.map((row) => row.id);
}
