import "server-only";

import { MAX_FILE_BYTES } from "@/features/imports/schemas";
import { type ApiDeps, gateManager, orgIdParam } from "@/server/http/api-gate";
import { errorResponse, jsonResponse, NO_STORE, readBody, readJson } from "@/server/http/responses";

import { openStatementDownload, registerStatement, storeStatementContent } from "./files";

/** Registration bodies are tiny; anything near this is not a registration. */
const REGISTER_MAX_BYTES = 4 * 1024;

/** `POST /api/statements` (architecture §9.1). */
export async function handleRegisterStatement(request: Request, deps: ApiDeps): Promise<Response> {
  const body = await readJson(request, REGISTER_MAX_BYTES);
  const orgId = body.ok && typeof body.value === "object" && body.value !== null && "orgId" in body.value ? body.value.orgId : null;
  const gate = await gateManager(request, deps, orgId);
  if (!gate.ok) {
    return gate.response;
  }
  if (!body.ok) {
    return errorResponse(body.code);
  }
  const result = await registerStatement(deps.db, gate.member, body.value);
  return result.ok ? jsonResponse(result.value, result.value.alreadyStored ? 200 : 201) : errorResponse(result.code, result.fieldErrors);
}

/**
 * `PUT /api/statements/{fileId}/content?orgId=`: the original bytes. The
 * size is checked from `Content-Length` and again while reading (T-IN-02);
 * the content type must be one of the two allowlisted ones (T-FILE-03).
 */
export async function handleStatementContent(request: Request, deps: ApiDeps, fileId: string): Promise<Response> {
  const gate = await gateManager(request, deps, orgIdParam(request));
  if (!gate.ok) {
    return gate.response;
  }
  const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" && type !== "text/csv") {
    return errorResponse("UNSUPPORTED_FILE");
  }
  const body = await readBody(request, MAX_FILE_BYTES);
  if (!body.ok) {
    return errorResponse(body.code);
  }
  const result = await storeStatementContent(deps.db, deps.store, gate.member, fileId, body.bytes);
  return result.ok ? jsonResponse(result.value) : errorResponse(result.code, result.fieldErrors);
}

/** `filename*` per RFC 6266/5987, plus an ASCII fallback without quotes or path characters. */
function contentDisposition(fileName: string): string {
  const ascii = fileName.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/["\\/;]/g, "_") || "vypis";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * `GET /api/files/{fileId}?orgId=`: the original, always as an attachment
 * with `nosniff` and no caching, so it can never render as a page (T-FILE-03).
 */
export async function handleStatementDownload(request: Request, deps: ApiDeps, fileId: string): Promise<Response> {
  const gate = await gateManager(request, deps, orgIdParam(request));
  if (!gate.ok) {
    return gate.response;
  }
  const result = await openStatementDownload(deps.db, deps.store, gate.member, fileId);
  if (!result.ok) {
    return errorResponse(result.code);
  }
  return new Response(result.value.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": result.value.contentType,
      "Content-Length": String(result.value.size),
      "Content-Disposition": contentDisposition(result.value.fileName),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
