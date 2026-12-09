import "server-only";

import { chunkBody } from "@/features/imports/parser/chunks";
import { parseStatement } from "@/features/imports/parser";
import { chunkIdempotencyKey, mappingSpecSchema } from "@/features/imports/schemas";
import { completeImport, createImport, ingestChunk } from "@/features/imports/server/ingest";
import { registerStatement, storeStatementContent } from "@/features/statements/server/files";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import type { Result } from "@/server/errors";
import { PermanentJobError } from "@/server/jobs/consumer";
import type { JobMessage } from "@/server/jobs/messages";
import type { StatementStore } from "@/server/storage/statement-store";
import { sha256Hex } from "@/shared/sha256";

import type { StatementFixture } from "../seed/statements";

/**
 * Puts one generated statement through the same services a broker's upload
 * uses (architecture §7.2): register the file, store its bytes in R2, parse
 * it with the browser's parser, send the rows in chunks and complete the
 * import, which records its matching job. Every step is idempotent, so a
 * redelivered stage resumes where the last one stopped.
 */

export interface DemoInsurer {
  insurerId: string;
  templateId: string;
  spec: unknown;
}

function unwrap<T>(result: Result<T>, step: string): T {
  if (result.ok) {
    return result.value;
  }
  // Validation failures repeat on every delivery; anything else may be transient.
  if (result.code === "VALIDATION" || result.code === "NOT_FOUND" || result.code === "PERIOD_CLOSED") {
    throw new PermanentJobError(`seed_${step}_${result.code.toLowerCase()}`);
  }
  throw new Error(`seed_${step}_${result.code.toLowerCase()}`);
}

/** A stable UUID (v4 layout) from a hex digest, for idempotency keys. */
function uuidFromHex(hex: string): string {
  const variant = ((Number.parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Registers and stores the file; returns its id. */
export async function storeDemoStatement(db: Db, store: StatementStore, member: MemberContext, insurer: DemoInsurer, month: string, fixture: StatementFixture): Promise<{ fileId: string; sha256: string; bytes: Uint8Array<ArrayBuffer> }> {
  const bytes = new Uint8Array(fixture.bytes);
  const sha256 = await sha256Hex(bytes);
  const registered = unwrap(
    await registerStatement(db, member, {
      orgId: member.orgId,
      insurerId: insurer.insurerId,
      period: month,
      originalName: fixture.fileName,
      fileKind: fixture.fileKind,
      sizeBytes: bytes.byteLength,
      sha256,
    }),
    "register",
  );
  if (!registered.alreadyStored) {
    unwrap(await storeStatementContent(db, store, member, registered.fileId, bytes), "store");
  }
  return { fileId: registered.fileId, sha256, bytes };
}

/** Stores, parses, ingests and completes one statement; returns the matching job's message to send. */
export async function importDemoStatement(db: Db, store: StatementStore, member: MemberContext, insurer: DemoInsurer, month: string, fixture: StatementFixture): Promise<JobMessage | null> {
  const { fileId, sha256, bytes } = await storeDemoStatement(db, store, member, insurer, month, fixture);
  const spec = mappingSpecSchema.parse(insurer.spec);
  const parsed = parseStatement({ bytes, fileName: fixture.fileName, mapping: { templateId: insurer.templateId, insurerId: insurer.insurerId, spec }, templates: [], insurers: [] });
  if (!parsed.ok || parsed.statement.status !== "ready" || parsed.statement.errorCount > 0) {
    throw new PermanentJobError("seed_parse_failed");
  }
  const { statement, rows } = parsed;
  const created = unwrap(
    await createImport(db, member, {
      orgId: member.orgId,
      fileId,
      mappingTemplateId: insurer.templateId,
      encoding: statement.encoding,
      declaredRowCount: rows.length,
      declaredChunkCount: statement.chunkCount,
      declaredAmountMinor: statement.amountTotalMinor,
      skippedRowCount: 0,
      idempotencyKey: uuidFromHex(await sha256Hex(`${member.orgId}:${sha256}:import`)),
    }),
    "create",
  );
  if (created.status === "created" || created.status === "receiving") {
    const have = new Set(created.receivedChunks);
    for (let index = 0; index < statement.chunkCount; index += 1) {
      if (have.has(index)) {
        continue;
      }
      const body = chunkBody(rows, index);
      const bodySha256 = await sha256Hex(body);
      unwrap(
        await ingestChunk(db, member, {
          importId: created.importId,
          index,
          idempotencyKey: chunkIdempotencyKey(created.importId, index, bodySha256),
          bodySha256,
          body: JSON.parse(body) as unknown,
        }),
        "chunk",
      );
    }
  }
  const completed = unwrap(await completeImport(db, member, created.importId), "complete");
  if (completed.status !== "accepted") {
    throw new PermanentJobError(`seed_complete_${completed.status}`);
  }
  return completed.message;
}

/** Marks the waiting month's files as samples: stored, not imported, offered to the broker. */
export async function markSample(db: Db, member: MemberContext, fileId: string): Promise<void> {
  await withUserTx(db, member, (tx) => tx.statementFile.update({ where: { id: fileId }, data: { isSample: true }, select: { id: true } }));
}
