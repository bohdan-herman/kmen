import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { getImportContext } from "@/features/imports/server/context";
import { completeImport, createImport, getImportStatus, ingestChunk } from "@/features/imports/server/ingest";
import { handleChunk, handleComplete, handleCreateImport, handleImportStatus } from "@/features/imports/server/routes";
import { saveMappingTemplate } from "@/features/imports/server/templates";
import { discardStatement, openStatementDownload } from "@/features/statements/server/files";
import { listStatementLibrary } from "@/features/statements/server/library";
import { handleRegisterStatement, handleStatementContent, handleStatementDownload } from "@/features/statements/server/routes";
import type { MemberContext } from "@/server/auth/context";
import type { ApiDeps } from "@/server/http/api-gate";
import { policyKey } from "@/shared/policy-key";
import { sha256Hex } from "@/shared/sha256";

import { allowAll, denyAll, FakeQueue, MemoryBucket } from "../support/bindings";
import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * The statement and import routes end to end against Postgres with RLS:
 * register → bytes → import → chunks → complete (ADR 0007, ADR 0008). The
 * browser is played by the test, including a browser that lies: replayed
 * chunks, tampered line numbers, wrong totals, another tenant's ids.
 */

const h = setupIsolationWorld();
const APP_URL = "https://kmen.example.dev";
const bucket = new MemoryBucket();
const jobs = new FakeQueue();
const SPEC = {
  version: 1,
  sheets: { mode: "first" },
  headerRow: 1,
  headerRows: 1,
  columns: { policyNumber: "Smlouva", amount: "Provize" },
  decimal: ",",
  dates: "d.m.yyyy",
  kind: { source: "sign" },
  skipPrefixes: [],
} as const;

function deps(userId: string | null, members: Record<string, MemberContext>, limit: RateLimit = allowAll): ApiDeps {
  return {
    db: h.db(),
    appUrl: APP_URL,
    ingestLimit: limit,
    store: bucket.asBinding(),
    jobs: jobs.asBinding(),
    userId: () => Promise.resolve(userId),
    member: (orgId) => Promise.resolve(members[orgId] ?? null),
  };
}

function manager(): MemberContext {
  const { managerX, orgX } = h.world();
  return memberCtx(managerX, orgX, "manager");
}

function managerDeps(limit: RateLimit = allowAll): ApiDeps {
  return deps(h.world().managerX, { [h.world().orgX]: manager() }, limit);
}

function request(method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}): Request {
  return new Request(`${APP_URL}${path}`, { method, headers: { Origin: APP_URL, ...headers }, body });
}

function json(method: string, path: string, value: unknown): Request {
  return request(method, path, JSON.stringify(value), { "Content-Type": "application/json" });
}

/** A small, unique CSV: identical bytes would resolve to the same stored file. */
function csvBytes(): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`Smlouva;Provize\nP-1;100,00\n# ${randomUUID()}\n`);
}

async function storedFile(d: ApiDeps, bytes = csvBytes(), period = "2026-11"): Promise<string> {
  const { orgX } = h.world();
  const registered = await handleRegisterStatement(
    json("POST", "/api/statements", {
      orgId: orgX,
      insurerId: h.seed().insurers.x,
      period,
      originalName: "Výpis listopad.csv",
      fileKind: "csv",
      sizeBytes: bytes.byteLength,
      sha256: await sha256Hex(bytes),
    }),
    d,
  );
  expect(registered.status).toBe(201);
  const { fileId } = await registered.json<{ fileId: string }>();
  const stored = await handleStatementContent(request("PUT", `/api/statements/${fileId}/content?orgId=${orgX}`, bytes, { "Content-Type": "text/csv" }), d, fileId);
  expect(stored.status).toBe(200);
  return fileId;
}

function rows(count: number, first = 1, amountMinor = 100) {
  return Array.from({ length: count }, (_, offset) => {
    const lineNo = first + offset;
    return { lineNo, kind: "renewal", policyNumberRaw: `P-${lineNo}`, amountMinor, raw: { Smlouva: `P-${lineNo}`, Provize: "1,00" } };
  });
}

async function createdImport(d: ApiDeps, fileId: string, declaredRowCount: number, declaredAmountMinor: number): Promise<string> {
  const response = await handleCreateImport(
    json("POST", "/api/imports", {
      orgId: h.world().orgX,
      fileId,
      mappingTemplateId: null,
      encoding: "utf-8",
      declaredRowCount,
      declaredChunkCount: Math.ceil(declaredRowCount / 2000),
      declaredAmountMinor,
      skippedRowCount: 0,
      idempotencyKey: randomUUID(),
    }),
    d,
  );
  expect(response.status).toBe(201);
  return (await response.json<{ importId: string }>()).importId;
}

async function putChunk(d: ApiDeps, importId: string, index: number, body: unknown, key?: string): Promise<Response> {
  const text = JSON.stringify(body);
  const sha = await sha256Hex(new TextEncoder().encode(text));
  return handleChunk(
    request("PUT", `/api/imports/${importId}/chunks/${index}?orgId=${h.world().orgX}`, text, {
      "Content-Type": "application/json",
      "Idempotency-Key": key ?? `${importId}:${index}:${sha}`,
    }),
    d,
    importId,
    String(index),
  );
}

function complete(d: ApiDeps, importId: string): Promise<Response> {
  return handleComplete(request("POST", `/api/imports/${importId}/complete?orgId=${h.world().orgX}`), d, importId);
}

describe("statement files", () => {
  it("registers, stores, deduplicates and downloads an original as an attachment", async () => {
    const d = managerDeps();
    const bytes = csvBytes();
    const fileId = await storedFile(d, bytes);
    const again = await handleRegisterStatement(
      json("POST", "/api/statements", {
        orgId: h.world().orgX,
        insurerId: h.seed().insurers.x,
        period: "2026-11",
        originalName: "kopie.csv",
        fileKind: "csv",
        sizeBytes: bytes.byteLength,
        sha256: await sha256Hex(bytes),
      }),
      d,
    );
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ fileId, status: "stored", alreadyStored: true, duplicate: { importId: null } });

    const download = await handleStatementDownload(request("GET", `/api/files/${fileId}?orgId=${h.world().orgX}`), d, fileId);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toMatch(/^attachment; filename="Vypis listopad.csv"; filename\*=UTF-8''V%C3%BDpis%20listopad\.csv$/);
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
    const audited = await h.owner().auditEvent.findMany({ where: { orgId: h.world().orgX, subjectId: fileId }, select: { action: true } });
    expect(audited.map((event) => event.action).sort()).toEqual(["statement.download", "statement.upload"]);
  });

  it("refuses bytes that do not match the registration", async () => {
    const d = managerDeps();
    const { orgX } = h.world();
    const register = async (bytes: Uint8Array, sha256: string) => {
      const response = await handleRegisterStatement(
        json("POST", "/api/statements", { orgId: orgX, insurerId: h.seed().insurers.x, period: "2026-11", originalName: "x.csv", fileKind: "csv", sizeBytes: bytes.byteLength, sha256 }),
        d,
      );
      return (await response.json<{ fileId: string }>()).fileId;
    };
    const put = (fileId: string, bytes: BodyInit, type = "text/csv", headers: Record<string, string> = {}) =>
      handleStatementContent(request("PUT", `/api/statements/${fileId}/content?orgId=${orgX}`, bytes, { "Content-Type": type, ...headers }), d, fileId);

    const bytes = csvBytes();
    const otherHash = await register(bytes, await sha256Hex(csvBytes()));
    expect(await (await put(otherHash, bytes)).json()).toMatchObject({ code: "HASH_MISMATCH" });

    const binary = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]);
    const pdf = await register(binary, await sha256Hex(binary));
    expect((await put(pdf, binary)).status).toBe(415);

    const typed = await register(bytes, await sha256Hex(bytes));
    expect((await put(typed, bytes, "text/html")).status).toBe(415);
    expect((await put(typed, bytes, "text/csv", { "Content-Length": String(16 * 1024 * 1024) })).status).toBe(413);
    expect((await h.owner().statementFile.findUnique({ where: { id: typed } }))?.status).toBe("uploading");
  });

  it("stores originals under the canonical organisation prefix, and the database refuses any other (SEC-05)", async () => {
    const { orgX } = h.world();
    const fileId = await storedFile(managerDeps());
    expect((await h.owner().statementFile.findUniqueOrThrow({ where: { id: fileId } })).r2Key.startsWith(`org/${orgX}/`)).toBe(true);

    // A member context that carried the caller's spelling of the id (before getMembership returned the canonical one).
    const upper = orgX.toUpperCase();
    const spelled = deps(h.world().managerX, { [upper]: memberCtx(h.world().managerX, upper, "manager") });
    const bytes = new TextEncoder().encode("jiný obsah;1\n");
    await expect(
      handleRegisterStatement(
        json("POST", "/api/statements", { orgId: upper, insurerId: h.seed().insurers.x, period: "2026-11", originalName: "velka.csv", fileKind: "csv", sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) }),
        spelled,
      ),
    ).rejects.toThrow(/statement_files_r2_key_prefix/);
    expect(await h.owner().statementFile.count({ where: { orgId: orgX, r2Key: { startsWith: `org/${upper}/` } } })).toBe(0);
  });

  it("discards a file with its imports and lines, and a later upload of the same bytes revives it", async () => {
    const d = managerDeps();
    const bytes = csvBytes();
    const fileId = await storedFile(d, bytes);
    const importId = await createdImport(d, fileId, 3, 300);
    expect((await putChunk(d, importId, 0, { rows: rows(3) })).status).toBe(200);

    expect(await discardStatement(h.db(), manager(), { orgId: h.world().orgX, fileId })).toEqual({ ok: true, value: null });
    expect(await h.owner().statementLine.count({ where: { importId } })).toBe(0);
    expect((await h.owner().statementImport.findUnique({ where: { id: importId } }))?.status).toBe("discarded");
    expect((await h.owner().statementFile.findUnique({ where: { id: fileId } }))?.status).toBe("discarded");

    const revived = await handleRegisterStatement(
      json("POST", "/api/statements", { orgId: h.world().orgX, insurerId: h.seed().insurers.x, period: "2026-11", originalName: "znovu.csv", fileKind: "csv", sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) }),
      d,
    );
    expect(revived.status).toBe(201);
    expect(await revived.json()).toMatchObject({ fileId, status: "uploading", alreadyStored: false });
  });
});

describe("imports", () => {
  it("receives chunks, completes when every row and haléř is there, and serves its status with an ETag", async () => {
    const d = managerDeps();
    const fileId = await storedFile(d);
    const importId = await createdImport(d, fileId, 2_500, 2_500 * 100);
    expect(await (await putChunk(d, importId, 0, { rows: rows(2_000) })).json()).toEqual({ received: 2_000, duplicate: false });
    expect(await (await putChunk(d, importId, 1, { rows: rows(500, 2_001) })).json()).toEqual({ received: 500, duplicate: false });

    const done = await complete(d, importId);
    expect(done.status).toBe(202);
    const accepted = await done.json<{ jobId: string; rowCount: number; amountTotalMinor: number }>();
    expect(accepted).toMatchObject({ rowCount: 2_500, amountTotalMinor: 250_000 });
    const job = await h.owner().jobRun.findUnique({ where: { id: accepted.jobId } });
    expect(job).toMatchObject({ type: "match_import", status: "queued", subjectId: importId, actorUserId: h.world().managerX });
    expect(jobs.sent).toContainEqual({ jobId: accepted.jobId, type: "match_import", orgId: h.world().orgX, actorUserId: h.world().managerX });
    const line = await h.owner().statementLine.findFirst({ where: { importId, lineNo: 7 } });
    expect(line).toMatchObject({ policyNumberRaw: "P-7", policyKey: policyKey("P-7", []), amountMinor: 100n, kind: "renewal" });

    const status = await handleImportStatus(request("GET", `/api/imports/${importId}?orgId=${h.world().orgX}`), d, importId);
    expect(await status.json()).toMatchObject({
      status: "matching",
      receivedChunks: [0, 1],
      receivedRowCount: 2_500,
      job: { jobId: accepted.jobId, status: "queued", progress: null },
      summary: null,
    });
    const etag = status.headers.get("etag") ?? "";
    const unchanged = await handleImportStatus(request("GET", `/api/imports/${importId}?orgId=${h.world().orgX}`, undefined, { "If-None-Match": etag }), d, importId);
    expect(unchanged.status).toBe(304);
  });

  it("answers a replayed chunk the same way any number of times and stores it once", async () => {
    const d = managerDeps();
    const importId = await createdImport(d, await storedFile(d), 10, 1_000);
    const body = { rows: rows(10) };
    const replies = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      replies.push(await (await putChunk(d, importId, 0, body)).json());
    }
    expect(replies[0]).toEqual({ received: 10, duplicate: false });
    expect(replies.slice(1)).toEqual(Array.from({ length: 4 }, () => ({ received: 10, duplicate: true })));
    expect(await h.owner().statementLine.count({ where: { importId } })).toBe(10);
    expect((await h.owner().statementImport.findUnique({ where: { id: importId } }))?.receivedRowCount).toBe(10);
    expect(await (await putChunk(d, importId, 0, { rows: rows(10, 1, 200) })).json()).toMatchObject({ code: "CHUNK_MISMATCH" });
  });

  it("refuses chunks a browser tampered with", async () => {
    const d = managerDeps();
    const importId = await createdImport(d, await storedFile(d), 3, 300);
    const fieldErrors = async (response: Promise<Response>) => (await (await response).json<{ fieldErrors?: Record<string, string[]> }>()).fieldErrors;

    expect(await fieldErrors(putChunk(d, importId, 0, { rows: rows(3, 2) }))).toEqual({ "rows.0.lineNo": ["out_of_range"] });
    expect(await fieldErrors(putChunk(d, importId, 0, { rows: rows(2) }))).toEqual({ rows: ["count"] });
    expect(await fieldErrors(putChunk(d, importId, 0, { rows: rows(3) }, `${importId}:0:${"0".repeat(64)}`))).toEqual({ "Idempotency-Key": ["mismatch"] });
    expect(await fieldErrors(putChunk(d, importId, 1, { rows: rows(3) }))).toEqual({ index: ["out_of_range"] });
    const noKey = rows(3).map((row, offset) => (offset === 1 ? { ...row, policyNumberRaw: "- / -" } : row));
    expect(await fieldErrors(putChunk(d, importId, 0, { rows: noKey }))).toEqual({ "rows.1.policyNumberRaw": ["no_policy_key"] });
    const positiveClawback = rows(3).map((row) => ({ ...row, kind: "clawback" }));
    expect(Object.keys((await fieldErrors(putChunk(d, importId, 0, { rows: positiveClawback }))) ?? {})).toContain("rows.0.amountMinor");
    const extraField = rows(3).map((row) => ({ ...row, orgId: h.world().orgY }));
    expect((await putChunk(d, importId, 0, { rows: extraField })).status).toBe(422);

    expect(await h.owner().statementLine.count({ where: { importId } })).toBe(0);
    expect(await h.owner().importChunk.count({ where: { importId } })).toBe(0);
  });

  it("names the missing chunks, then completes once they arrive", async () => {
    const d = managerDeps();
    const importId = await createdImport(d, await storedFile(d), 2_001, 2_001 * 100);
    await putChunk(d, importId, 0, { rows: rows(2_000) });
    const missing = await complete(d, importId);
    expect(missing.status).toBe(409);
    expect(await missing.json()).toEqual({ ok: false, code: "CHUNKS_MISSING", missingChunks: [1] });
    await putChunk(d, importId, 1, { rows: rows(1, 2_001) });
    const first = await complete(d, importId);
    const again = await complete(d, importId);
    expect(first.status).toBe(202);
    expect(again.status).toBe(202);
    expect((await again.json<{ jobId: string }>()).jobId).toBe((await first.json<{ jobId: string }>()).jobId);
  });

  it("answers 503 when the queue refuses the job, keeps it queued, and sends it on the retry", async () => {
    const d = managerDeps();
    const importId = await createdImport(d, await storedFile(d), 1, 100);
    await putChunk(d, importId, 0, { rows: rows(1) });
    jobs.failNext = true;
    const refused = await complete(d, importId);
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ ok: false, code: "UNAVAILABLE" });
    const job = await h.owner().jobRun.findFirst({ where: { subjectId: importId } });
    expect(job?.status).toBe("queued");
    const retried = await complete(d, importId);
    expect(retried.status).toBe(202);
    expect(jobs.sent).toContainEqual(expect.objectContaining({ jobId: job?.id }));
  });

  it("revives a dead matching job when the import is completed again", async () => {
    const d = managerDeps();
    const importId = await createdImport(d, await storedFile(d), 1, 100);
    await putChunk(d, importId, 0, { rows: rows(1) });
    const { jobId } = await (await complete(d, importId)).json<{ jobId: string }>();
    await h.owner().jobRun.update({ where: { id: jobId }, data: { status: "dead", lastError: "retries_exhausted", attempts: 6 } });
    const again = await complete(d, importId);
    expect(again.status).toBe(202);
    expect(await h.owner().jobRun.findUnique({ where: { id: jobId } })).toMatchObject({ status: "queued", attempts: 0, lastError: null });
  });

  it("fails an import whose stored sum differs from the declared one and removes its lines", async () => {
    const d = managerDeps();
    const importId = await createdImport(d, await storedFile(d), 3, 301);
    await putChunk(d, importId, 0, { rows: rows(3) });
    const mismatch = await complete(d, importId);
    expect(mismatch.status).toBe(422);
    expect(await mismatch.json()).toEqual({ ok: false, code: "TOTALS_MISMATCH", declared: { rowCount: 3, amountMinor: 301 }, received: { rowCount: 3, amountMinor: 300 } });
    expect((await h.owner().statementImport.findUnique({ where: { id: importId } }))?.status).toBe("failed");
    expect(await h.owner().statementLine.count({ where: { importId } })).toBe(0);
    expect((await putChunk(d, importId, 0, { rows: rows(3, 1, 101) })).status).toBe(409);
  });

  it("returns the same import for a retried create and for a second import of the same file", async () => {
    const d = managerDeps();
    const fileId = await storedFile(d);
    const body = {
      orgId: h.world().orgX,
      fileId,
      mappingTemplateId: null,
      encoding: null,
      declaredRowCount: 1,
      declaredChunkCount: 1,
      declaredAmountMinor: 100,
      skippedRowCount: 0,
      idempotencyKey: randomUUID(),
    };
    const first = await (await handleCreateImport(json("POST", "/api/imports", body), d)).json<{ importId: string }>();
    const retried = await (await handleCreateImport(json("POST", "/api/imports", body), d)).json<{ importId: string }>();
    const second = await (await handleCreateImport(json("POST", "/api/imports", { ...body, idempotencyKey: randomUUID() }), d)).json<{ importId: string }>();
    expect(retried.importId).toBe(first.importId);
    expect(second.importId).toBe(first.importId);
    const wrongChunks = await handleCreateImport(json("POST", "/api/imports", { ...body, declaredChunkCount: 2, idempotencyKey: randomUUID() }), d);
    expect(wrongChunks.status).toBe(422);
  });

  it("refuses a template of another insurer and an import into a closed month", async () => {
    const d = managerDeps();
    const { orgX, ownerX } = h.world();
    const create = (fileId: string, mappingTemplateId: string | null) =>
      handleCreateImport(
        json("POST", "/api/imports", { orgId: orgX, fileId, mappingTemplateId, encoding: null, declaredRowCount: 1, declaredChunkCount: 1, declaredAmountMinor: 100, skippedRowCount: 0, idempotencyKey: randomUUID() }),
        d,
      );
    const other = await h.owner().insurer.create({ data: { orgId: orgX, name: "Jiná pojišťovna", shortCode: "JIN", statementDayOfMonth: 5 } });
    const foreign = await h.owner().mappingTemplate.create({ data: { orgId: orgX, insurerId: other.id, name: "Jiná", version: 1, spec: SPEC, createdById: ownerX } });
    expect(await (await create(await storedFile(d), foreign.id)).json()).toMatchObject({ code: "VALIDATION", fieldErrors: { mappingTemplateId: ["foreign_template"] } });

    await h.owner().period.create({ data: { orgId: orgX, month: new Date("2026-09-01T00:00:00Z"), status: "closed", closedAt: new Date(), closedById: ownerX } });
    const closed = await create(await storedFile(d, csvBytes(), "2026-09"), null);
    expect(closed.status).toBe(409);
    expect(await closed.json()).toMatchObject({ code: "PERIOD_CLOSED" });
  });
});

describe("the gate in front of every route", () => {
  it("checks Origin, session, membership, role and the ingest rate limit in that order", async () => {
    const { orgX, advisorX, managerX, orgY } = h.world();
    const path = `/api/imports/${randomUUID()}?orgId=${orgX}`;
    const status = async (d: ApiDeps, init: Request) => (await handleComplete(init, d, randomUUID())).status;

    expect(await status(managerDeps(), new Request(`${APP_URL}${path}`, { method: "POST" }))).toBe(403);
    expect(await status(managerDeps(), new Request(`${APP_URL}${path}`, { method: "POST", headers: { Origin: "https://evil.example" } }))).toBe(403);
    expect(await status(deps(null, {}), request("POST", path))).toBe(401);
    expect(await status(deps(advisorX, { [orgX]: memberCtx(advisorX, orgX, "advisor") }), request("POST", path))).toBe(404);
    expect(await status(deps(managerX, {}), request("POST", `/api/imports/x?orgId=${orgY}`))).toBe(404);
    const limited = await handleComplete(request("POST", path), managerDeps(denyAll), randomUUID());
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("10");
  });
});

describe("tenant isolation through the data layer", () => {
  it("never reaches org Y's file or import with a context forged for org Y", async () => {
    const { managerX, orgY } = h.world();
    const forged = memberCtx(managerX, orgY, "manager");
    const seed = h.seed();
    const importY = seed.imports.y;
    const fileY = await h.owner().statementImport.findUniqueOrThrow({ where: { id: importY }, select: { fileId: true } });

    expect(
      await createImport(h.db(), forged, {
        orgId: orgY,
        fileId: fileY.fileId,
        mappingTemplateId: null,
        encoding: null,
        declaredRowCount: 1,
        declaredChunkCount: 1,
        declaredAmountMinor: 0,
        skippedRowCount: 0,
        idempotencyKey: randomUUID(),
      }),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    const body = { rows: rows(1) };
    const bodySha256 = await sha256Hex(new TextEncoder().encode(JSON.stringify(body)));
    expect(await ingestChunk(h.db(), forged, { importId: importY, index: 1, idempotencyKey: `${importY}:1:${bodySha256}`, bodySha256, body })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await completeImport(h.db(), forged, importY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getImportStatus(h.db(), forged, importY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await openStatementDownload(h.db(), bucket.asBinding(), forged, fileY.fileId)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await discardStatement(h.db(), forged, { orgId: orgY, fileId: fileY.fileId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await saveMappingTemplate(h.db(), forged, { insurerId: seed.insurers.y, name: "Cizí", spec: SPEC })).toEqual({ ok: false, code: "NOT_FOUND" });

    expect((await h.owner().statementImport.findUnique({ where: { id: importY } }))?.status).toBe("created");
    expect((await h.owner().statementFile.findUnique({ where: { id: fileY.fileId } }))?.status).toBe("stored");
  });

  it("keeps advisors out of every statement function", async () => {
    const { advisorX, orgX } = h.world();
    const advisor = memberCtx(advisorX, orgX, "advisor");
    expect(await listStatementLibrary(h.db(), advisor, "2026-11")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getImportContext(h.db(), advisor, "2026-11")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await completeImport(h.db(), advisor, h.seed().imports.x)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await saveMappingTemplate(h.db(), advisor, { insurerId: h.seed().insurers.x, name: "Poradce", spec: SPEC })).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("library, import context and templates", () => {
  it("lists the months, the insurers and each file's latest import; waiting files are offered for import", async () => {
    const d = managerDeps();
    const waitingId = await storedFile(d);
    const importedId = await storedFile(d);
    const importId = await createdImport(d, importedId, 1, 100);
    await putChunk(d, importId, 0, { rows: rows(1) });
    await complete(d, importId);

    const library = await listStatementLibrary(h.db(), manager(), "2026-11");
    if (!library.ok) throw new Error(library.code);
    expect(library.value.months).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(library.value.insurers.map((insurer) => insurer.id)).toContain(h.seed().insurers.x);
    expect(library.value.insurers.map((insurer) => insurer.id)).not.toContain(h.seed().insurers.y);
    expect(library.value.files.find((file) => file.fileId === importedId)?.latestImport).toMatchObject({ importId, status: "matching", rowCount: 1 });
    expect(library.value.files.find((file) => file.fileId === waitingId)?.latestImport).toBeNull();

    const context = await getImportContext(h.db(), manager(), "2026-11");
    if (!context.ok) throw new Error(context.code);
    expect(context.value.monthClosed).toBe(false);
    expect(context.value.waiting.map((file) => file.fileId)).toContain(waitingId);
    expect(context.value.waiting.map((file) => file.fileId)).not.toContain(importedId);
  });

  it("saves a mapping as the next version of the insurer's template and validates the spec", async () => {
    const name = `Šablona ${randomUUID().slice(0, 8)}`;
    const save = (spec: unknown) => saveMappingTemplate(h.db(), manager(), { insurerId: h.seed().insurers.x, name, spec });
    expect(await save(SPEC)).toMatchObject({ ok: true, value: { name, version: 1 } });
    expect(await save(SPEC)).toMatchObject({ ok: true, value: { name, version: 2 } });
    expect(await save({ ...SPEC, columns: { amount: "Provize" } })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await save({ ...SPEC, headerRow: 0 })).toEqual({ ok: false, code: "VALIDATION" });
  });
});
