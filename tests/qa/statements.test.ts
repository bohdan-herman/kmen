import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { getImportStatus } from "@/features/imports/server/ingest";
import { getInbox } from "@/features/matching/server/inbox";
import { cellState } from "@/features/statements/components/cell-state";
import { discardStatement, openStatementDownload, registerStatement, storeStatementContent } from "@/features/statements/server/files";
import { type LibraryDto, listStatementLibrary } from "@/features/statements/server/library";
import type { ImportStatus } from "@/server/db/generated/client";
import type { Result } from "@/server/errors";
import { sha256Hex } from "@/shared/sha256";

import { MemoryBucket } from "../support/bindings";
import { qaInsurer, setupQaWorld } from "./support";

/**
 * Statement files and imports (US-10, US-11, architecture §7.2/§9.1,
 * 04-screens §3): the library grid against the rows that exist, the
 * duplicate rule, download and discard by role and tenant, the import status
 * summary. Rows are created as the database owner so each test knows them.
 */

const h = setupQaWorld();

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

function month(m: string): Date {
  return new Date(`${m}-01T00:00:00Z`);
}

interface FileSpec {
  orgId: string;
  insurerId: string;
  month: string;
  fileStatus?: "uploading" | "stored" | "discarded";
  importStatus?: ImportStatus | null;
  isSample?: boolean;
}

/** A statement file and, unless `importStatus` is null, one import of it. */
async function statement(spec: FileSpec): Promise<{ fileId: string; importId: string | null }> {
  const owner = h.owner();
  const sha = await sha256Hex(new TextEncoder().encode(randomUUID()));
  const file = await owner.statementFile.create({
    data: {
      orgId: spec.orgId,
      insurerId: spec.insurerId,
      period: month(spec.month),
      status: spec.fileStatus ?? "stored",
      originalName: `vypis-${spec.month}.csv`,
      fileKind: "csv",
      contentType: "text/csv",
      sizeBytes: 100,
      sha256: sha,
      r2Key: `org/${spec.orgId}/statements/${sha}.csv`,
      isSample: spec.isSample ?? false,
    },
  });
  if (spec.importStatus === null || spec.importStatus === undefined) {
    return { fileId: file.id, importId: null };
  }
  await owner.period.createMany({ data: [{ orgId: spec.orgId, month: month(spec.month) }], skipDuplicates: true });
  const created = await owner.statementImport.create({
    data: {
      orgId: spec.orgId,
      insurerId: spec.insurerId,
      fileId: file.id,
      period: month(spec.month),
      status: spec.importStatus,
      rulesVersion: 1,
      declaredRowCount: 2,
      declaredChunkCount: 1,
      declaredAmountMinor: 0n,
      idempotencyKey: randomUUID(),
      createdById: h.world().ownerX,
    },
  });
  return { fileId: file.id, importId: created.id };
}

function cell(library: LibraryDto, insurerId: string, m: string, now: Date) {
  const insurer = library.insurers.find((i) => i.id === insurerId);
  if (insurer === undefined) {
    throw new Error("insurer not in the library");
  }
  return cellState(insurer, m, library.files, now);
}

describe("statement library grid (insurers × months)", () => {
  it("shows each cell's state from the rows that exist: not expected, overdue, received, waiting, failed, missing", async () => {
    const { orgX } = h.world();
    const ins = await qaInsurer(h.owner(), orgX, "Gridová pojišťovna");
    await h.owner().insurer.update({ where: { id: ins }, data: { createdAt: new Date("2026-08-15T10:00:00Z") } });
    const inactive = await qaInsurer(h.owner(), orgX, "Bývalá pojišťovna");
    await h.owner().insurer.update({ where: { id: inactive }, data: { active: false } });
    await statement({ orgId: orgX, insurerId: ins, month: "2026-08", fileStatus: "discarded", importStatus: "discarded" });
    const sep = await statement({ orgId: orgX, insurerId: ins, month: "2026-09", importStatus: "ready" });
    const oct = await statement({ orgId: orgX, insurerId: ins, month: "2026-10", importStatus: null, isSample: true });
    const novReady = await statement({ orgId: orgX, insurerId: ins, month: "2026-11", importStatus: "ready" });
    const novFailed = await statement({ orgId: orgX, insurerId: ins, month: "2026-11", importStatus: "failed" });
    await statement({ orgId: orgX, insurerId: inactive, month: "2026-11", importStatus: "ready" });

    const library = unwrap(await listStatementLibrary(h.db(), h.actors().manager, "2026-12"));
    expect(library.months).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(library.insurers.map((i) => i.id)).not.toContain(inactive);
    const now = new Date("2026-12-10T12:00:00Z");
    expect(cell(library, ins, "2026-07", now).kind).toBe("not_expected");
    // The only August file was discarded: the statement is missing, and its day (10 Sep) + 3 days has passed.
    expect(cell(library, ins, "2026-08", now)).toEqual({ kind: "overdue", files: [] });
    expect(cell(library, ins, "2026-09", now)).toMatchObject({ kind: "received", files: [{ fileId: sep.fileId }] });
    expect(cell(library, ins, "2026-10", now)).toMatchObject({ kind: "waiting", files: [{ fileId: oct.fileId, isSample: true, latestImport: null }] });
    const november = cell(library, ins, "2026-11", now);
    expect(november.kind).toBe("failed");
    expect(november.files.map((f) => f.fileId).toSorted()).toEqual([novReady.fileId, novFailed.fileId].toSorted());
    expect(cell(library, ins, "2026-12", now).kind).toBe("missing");
    // Every file of the window and of active insurers is listed once; none of org Y's.
    const ownFiles = library.files.filter((f) => f.insurerId === ins);
    expect(ownFiles).toHaveLength(4);
  });

  it("turns a missing statement overdue only after the statement day + 3 days", async () => {
    const { orgX } = h.world();
    const ins = await qaInsurer(h.owner(), orgX, "Termínová pojišťovna");
    await h.owner().insurer.update({ where: { id: ins }, data: { createdAt: new Date("2026-01-01T00:00:00Z"), statementDayOfMonth: 10 } });
    const library = unwrap(await listStatementLibrary(h.db(), h.actors().manager, "2026-11"));
    // November's statement is due on 10 December; overdue from 14 December.
    expect(cell(library, ins, "2026-11", new Date("2026-12-13T12:00:00Z")).kind).toBe("missing");
    expect(cell(library, ins, "2026-11", new Date("2026-12-14T12:00:00Z")).kind).toBe("overdue");
  });

  it("is for managers only and per tenant", async () => {
    const a = h.actors();
    const ins = await qaInsurer(h.owner(), h.world().orgX, "Tajná pojišťovna");
    expect(await listStatementLibrary(h.db(), a.advisorA, "2026-11")).toEqual({ ok: false, code: "NOT_FOUND" });
    const asY = unwrap(await listStatementLibrary(h.db(), a.ownerY, "2026-11"));
    expect(asY.insurers.map((i) => i.id)).not.toContain(ins);
    expect(asY.files.map((f) => f.insurerId)).not.toContain(h.seed().insurers.x);
    const forged = unwrap(await listStatementLibrary(h.db(), a.forged, "2026-11"));
    expect(forged).toMatchObject({ insurers: [], files: [] });
  });
});

describe("register, download and discard", () => {
  const register = (insurerId: string, sha256: string, orgId = h.world().orgX) => ({
    orgId,
    insurerId,
    period: "2026-11",
    originalName: "provize.csv",
    fileKind: "csv",
    sizeBytes: 12,
    sha256,
  });

  it("the same bytes resolve to one file per organisation; other tenants get their own", async () => {
    const a = h.actors();
    const bucket = new MemoryBucket().asBinding();
    const bytes = new TextEncoder().encode("a;b\n1;2\n3;45");
    const sha = await sha256Hex(bytes);
    const first = unwrap(await registerStatement(h.db(), a.manager, register(h.seed().insurers.x, sha)));
    expect(first).toMatchObject({ status: "uploading", alreadyStored: false, duplicate: null });
    expect(unwrap(await registerStatement(h.db(), a.owner, register(h.seed().insurers.x, sha)))).toMatchObject({ fileId: first.fileId, alreadyStored: false });
    unwrap(await storeStatementContent(h.db(), bucket, a.manager, first.fileId, bytes));
    const again = unwrap(await registerStatement(h.db(), a.manager, register(h.seed().insurers.x, sha)));
    expect(again).toMatchObject({ fileId: first.fileId, status: "stored", alreadyStored: true, duplicate: { importId: null } });
    const inY = unwrap(await registerStatement(h.db(), a.ownerY, register(h.seed().insurers.y, sha, h.world().orgY)));
    expect(inY.fileId).not.toBe(first.fileId);
    expect(await h.owner().statementFile.count({ where: { sha256: sha } })).toBe(2);
  });

  it("refuses advisors, another tenant's insurer and an inactive insurer", async () => {
    const a = h.actors();
    const sha = "a".repeat(64);
    const inactive = await qaInsurer(h.owner(), h.world().orgX);
    await h.owner().insurer.update({ where: { id: inactive }, data: { active: false } });
    expect(await registerStatement(h.db(), a.advisorA, register(h.seed().insurers.x, sha))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await registerStatement(h.db(), a.manager, register(h.seed().insurers.y, sha))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await registerStatement(h.db(), a.manager, register(inactive, sha))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().statementFile.count({ where: { sha256: sha } })).toBe(0);
  });

  it("downloads a stored original for managers only, audits it, and never a discarded or foreign one", async () => {
    const a = h.actors();
    const bucket = new MemoryBucket().asBinding();
    const bytes = new TextEncoder().encode(`x;y\n${randomUUID()}`);
    const registered = unwrap(await registerStatement(h.db(), a.manager, { ...register(h.seed().insurers.x, await sha256Hex(bytes)), sizeBytes: bytes.byteLength }));
    unwrap(await storeStatementContent(h.db(), bucket, a.manager, registered.fileId, bytes));
    const download = unwrap(await openStatementDownload(h.db(), bucket, a.owner, registered.fileId));
    expect(download).toMatchObject({ fileName: "provize.csv", contentType: "text/csv", size: bytes.byteLength });
    expect(await h.owner().auditEvent.count({ where: { subjectId: registered.fileId, action: "statement.download" } })).toBe(1);
    expect(await openStatementDownload(h.db(), bucket, a.advisorA, registered.fileId)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await openStatementDownload(h.db(), bucket, a.ownerY, registered.fileId)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await openStatementDownload(h.db(), bucket, a.forged, registered.fileId)).toEqual({ ok: false, code: "NOT_FOUND" });
    unwrap(await discardStatement(h.db(), a.manager, { orgId: h.world().orgX, fileId: registered.fileId }));
    expect(await openStatementDownload(h.db(), bucket, a.manager, registered.fileId)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("discards once, by managers of the file's organisation only", async () => {
    const a = h.actors();
    const { orgX, orgY } = h.world();
    const { fileId } = await statement({ orgId: orgX, insurerId: h.seed().insurers.x, month: "2026-11", importStatus: "ready" });
    expect(await discardStatement(h.db(), a.advisorA, { orgId: orgX, fileId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await discardStatement(h.db(), a.ownerY, { orgId: orgY, fileId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await discardStatement(h.db(), a.manager, { orgId: orgY, fileId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await discardStatement(h.db(), a.manager, { orgId: orgX, fileId })).toEqual({ ok: true, value: null });
    expect(await discardStatement(h.db(), a.manager, { orgId: orgX, fileId })).toEqual({ ok: false, code: "NOT_FOUND" });
    const library = unwrap(await listStatementLibrary(h.db(), a.manager, "2026-11"));
    expect(library.files.map((f) => f.fileId)).not.toContain(fileId);
  });

  it("refuses to discard a statement of a closed month", async () => {
    const a = h.actors();
    const { orgX } = h.world();
    const ins = await qaInsurer(h.owner(), orgX);
    const { fileId, importId } = await statement({ orgId: orgX, insurerId: ins, month: "2026-04", importStatus: "ready" });
    await h.owner().statementLine.create({
      data: {
        orgId: orgX,
        importId: importId ?? "",
        insurerId: ins,
        period: month("2026-04"),
        lineNo: 1,
        kind: "renewal",
        policyNumberRaw: "X-1",
        policyKey: "X1",
        amountMinor: 100n,
        contentHash: randomUUID().replaceAll("-", ""),
        raw: {},
      },
    });
    await h.owner().period.updateMany({ where: { orgId: orgX, month: month("2026-04") }, data: { status: "closed" } });
    expect(await discardStatement(h.db(), a.manager, { orgId: orgX, fileId })).toEqual({ ok: false, code: "PERIOD_CLOSED" });
    expect(await h.owner().statementFile.findUnique({ where: { id: fileId }, select: { status: true } })).toEqual({ status: "stored" });
  });

  it("QA-52: discarding a matched statement removes its open missing-payment exceptions too", async () => {
    const a = h.actors();
    const { orgX } = h.world();
    const { fileId, importId } = await statement({ orgId: orgX, insurerId: h.seed().insurers.x, month: "2026-11", importStatus: "ready" });
    // What matching wrote for a policy the (wrong) statement did not pay: an import-level exception without a line.
    const missing = await h.owner().exception.create({
      data: {
        orgId: orgX,
        importId: importId ?? "",
        insurerId: h.seed().insurers.x,
        period: month("2026-11"),
        kind: "missing_payment",
        groupKey: "missing_payment",
        dedupeKey: `missing_payment:${randomUUID()}:2026-11`,
        policyId: h.seed().policies.xA,
        advisorId: h.world().advisorIdA,
        expectedAmountMinor: 120_00n,
        detail: {},
      },
    });
    const inboxQuery = { period: "2026-11", kind: "missing_payment" as const, insurer: h.seed().insurers.x };
    const before = unwrap(await getInbox(h.db(), a.manager, inboxQuery)).openCount;
    unwrap(await discardStatement(h.db(), a.manager, { orgId: orgX, fileId }));
    // The statement no longer counts anywhere, so neither may what matching concluded from it:
    // the inbox (and the period close, which needs zero open exceptions) must not keep it.
    expect(unwrap(await getInbox(h.db(), a.manager, inboxQuery)).openCount).toBe(before - 1);
    const left = await h.owner().exception.findUnique({ where: { id: missing.id }, select: { status: true } });
    expect(left === null || left.status !== "open").toBe(true);
  });
});

describe("import status", () => {
  it("summarises a ready import with the groups of its open exceptions only, for its own managers", async () => {
    const a = h.actors();
    const { orgX } = h.world();
    const { importId } = await statement({ orgId: orgX, insurerId: h.seed().insurers.x, month: "2026-11", importStatus: "ready" });
    const id = importId ?? "";
    const exception = (groupKey: string, status: "open" | "resolved") =>
      h.owner().exception.create({
        data: {
          orgId: orgX,
          importId: id,
          insurerId: h.seed().insurers.x,
          period: month("2026-11"),
          kind: "missing_payment",
          groupKey,
          dedupeKey: `${groupKey}:${randomUUID()}`,
          policyId: h.seed().policies.xA,
          status,
          ...(status === "resolved" ? { resolution: "not_an_issue" as const, resolvedAt: new Date() } : {}),
          detail: {},
        },
      });
    await exception("zeta", "open");
    await exception("alfa", "open");
    await exception("alfa", "open");
    await exception("beta", "resolved");
    const status = unwrap(await getImportStatus(h.db(), a.manager, id));
    expect(status.summary?.groupKeys).toEqual(["alfa", "zeta"]);
    expect(await getImportStatus(h.db(), a.advisorA, id)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getImportStatus(h.db(), a.ownerY, id)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getImportStatus(h.db(), a.manager, randomUUID())).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});
