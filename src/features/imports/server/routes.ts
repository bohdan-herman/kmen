import "server-only";

import { MAX_CHUNK_BODY_BYTES } from "@/features/imports/schemas";
import { type ApiDeps, gateManager, orgIdParam } from "@/server/http/api-gate";
import { errorResponse, jsonResponse, NO_STORE, readBody, readJson } from "@/server/http/responses";
import { sendJob } from "@/server/jobs/producer";
import { errorFields, log } from "@/server/log";
import { sha256Hex } from "@/shared/sha256";

import { completeImport, createImport, getImportStatus, ingestChunk } from "./ingest";

const CREATE_MAX_BYTES = 4 * 1024;

/** `POST /api/imports` (architecture §9.1). */
export async function handleCreateImport(request: Request, deps: ApiDeps): Promise<Response> {
  const body = await readJson(request, CREATE_MAX_BYTES);
  const orgId = body.ok && typeof body.value === "object" && body.value !== null && "orgId" in body.value ? body.value.orgId : null;
  const gate = await gateManager(request, deps, orgId);
  if (!gate.ok) {
    return gate.response;
  }
  if (!body.ok) {
    return errorResponse(body.code);
  }
  const result = await createImport(deps.db, gate.member, body.value);
  return result.ok ? jsonResponse(result.value, 201) : errorResponse(result.code, result.fieldErrors);
}

/**
 * `PUT /api/imports/{importId}/chunks/{n}?orgId=` with
 * `Idempotency-Key: {importId}:{n}:{sha256 of the body}`; body ≤ 1 MiB.
 * The hash is computed here from the exact bytes received.
 */
export async function handleChunk(request: Request, deps: ApiDeps, importId: string, index: string): Promise<Response> {
  const gate = await gateManager(request, deps, orgIdParam(request));
  if (!gate.ok) {
    return gate.response;
  }
  const raw = await readBody(request, MAX_CHUNK_BODY_BYTES);
  if (!raw.ok) {
    return errorResponse(raw.code);
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw.bytes));
  } catch {
    return errorResponse("VALIDATION");
  }
  const result = await ingestChunk(deps.db, gate.member, {
    importId,
    index,
    idempotencyKey: request.headers.get("idempotency-key"),
    bodySha256: await sha256Hex(raw.bytes),
    body,
  });
  return result.ok ? jsonResponse(result.value) : errorResponse(result.code, result.fieldErrors);
}

/**
 * `POST /api/imports/{importId}/complete?orgId=` → 202 `{ jobId }` once the
 * matching job is recorded and sent (ADR 0011), or 409 with the missing
 * chunks, or 422 on a totals mismatch. The message is sent after the
 * transaction commits; if the queue refuses it, 503 — the job stays queued,
 * a retry of this call sends it again and the stale-job sweep is the
 * backstop.
 */
export async function handleComplete(request: Request, deps: ApiDeps, importId: string): Promise<Response> {
  const gate = await gateManager(request, deps, orgIdParam(request));
  if (!gate.ok) {
    return gate.response;
  }
  const result = await completeImport(deps.db, gate.member, importId);
  if (!result.ok) {
    return errorResponse(result.code);
  }
  const outcome = result.value;
  switch (outcome.status) {
    case "accepted":
      try {
        await sendJob(deps.jobs, outcome.message);
      } catch (error) {
        log.error("job.send_failed", { jobId: outcome.jobId, orgId: gate.member.orgId, ...errorFields(error) });
        return errorResponse("UNAVAILABLE");
      }
      return jsonResponse({ jobId: outcome.jobId, rowCount: outcome.rowCount, amountTotalMinor: outcome.amountTotalMinor }, 202);
    case "missing_chunks":
      return jsonResponse({ ok: false, code: "CHUNKS_MISSING", missingChunks: outcome.missingChunks }, 409);
    case "totals_mismatch":
      return jsonResponse({ ok: false, code: "TOTALS_MISMATCH", declared: outcome.declared, received: outcome.received }, 422);
  }
}

/** `GET /api/imports/{importId}?orgId=` with `ETag` / `If-None-Match` for cheap polling. */
export async function handleImportStatus(request: Request, deps: ApiDeps, importId: string): Promise<Response> {
  const gate = await gateManager(request, deps, orgIdParam(request));
  if (!gate.ok) {
    return gate.response;
  }
  const result = await getImportStatus(deps.db, gate.member, importId);
  if (!result.ok) {
    return errorResponse(result.code);
  }
  const etag = `"${result.value.version}"`;
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { ...NO_STORE, ETag: etag } });
  }
  return jsonResponse(result.value, 200, { ETag: etag });
}
