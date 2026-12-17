import "server-only";

import { type ErrorCode, type FieldErrors, HTTP_STATUS } from "../errors";

/** Every API answer is private and uncacheable (T-FILE-03, architecture §9.1). */
export const NO_STORE = { "Cache-Control": "private, no-store" } as const;

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** A typed failure: the code and field errors only, never a message or stack (T-OUT-01). */
export function errorResponse(code: ErrorCode, fieldErrors?: FieldErrors, headers: Record<string, string> = {}): Response {
  return jsonResponse(fieldErrors === undefined ? { ok: false, code } : { ok: false, code, fieldErrors }, HTTP_STATUS[code], headers);
}

/** 429 with the binding's window so clients back off (wrangler.jsonc `ratelimits`). */
export function rateLimitedResponse(retryAfterSeconds: number): Response {
  return errorResponse("RATE_LIMITED", undefined, { "Retry-After": String(retryAfterSeconds) });
}

/**
 * Reads at most `maxBytes` of a request body, refusing early on a larger
 * `Content-Length` and while reading when the header lies (T-IN-02).
 */
export async function readBody(request: Request, maxBytes: number): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; code: "PAYLOAD_TOO_LARGE" | "VALIDATION" }> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    return { ok: false, code: "PAYLOAD_TOO_LARGE" };
  }
  if (request.body === null) {
    return { ok: false, code: "VALIDATION" };
  }
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { ok: false, code: "PAYLOAD_TOO_LARGE" };
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return { ok: true, bytes };
}

/** A JSON body of at most `maxBytes`, or a typed failure; the parse error itself is never echoed. */
export async function readJson(request: Request, maxBytes: number): Promise<{ ok: true; value: unknown } | { ok: false; code: "PAYLOAD_TOO_LARGE" | "VALIDATION" }> {
  const body = await readBody(request, maxBytes);
  if (!body.ok) {
    return body;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.bytes)) as unknown };
  } catch {
    return { ok: false, code: "VALIDATION" };
  }
}

/** `attachment` with an ASCII fallback name and the RFC 6266 `filename*` (T-FILE-03, T-OUT-02). */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/["\\/;]/g, "_") || "soubor";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
