import { chunkIdempotencyKey } from "@/features/imports/schemas";

/**
 * The browser side of the ingest protocol (ADR 0008, architecture §7.2):
 * register the file, send its bytes, create the import, send the chunks two
 * at a time with retries, complete. Every step is idempotent on the server,
 * so a reload or a dropped connection resumes from what the server holds.
 */

export type UploadFailure =
  | { kind: "totals"; field: "amount" | "rows"; server: number; file: number }
  | { kind: "period_closed" }
  /** The organisation's storage quota (files, bytes or lines) is used up. */
  | { kind: "quota" }
  | { kind: "rejected"; code: string }
  | { kind: "network" }
  | { kind: "unavailable" }
  /** The matching job gave up (dead); completing again revives it. */
  | { kind: "matching" };

export type UploadEvent =
  | { type: "registering" }
  | { type: "duplicate"; uploadedAt: string }
  | { type: "uploading"; chunk: number; total: number }
  | { type: "paused" }
  | { type: "completing" };

export interface UploadPlan {
  orgId: string;
  insurerId: string;
  month: string;
  fileName: string;
  fileKind: "xlsx" | "csv";
  file: Blob;
  sizeBytes: number;
  sha256: string;
  mappingTemplateId: string | null;
  encoding: "utf-8" | "windows-1250" | null;
  rowCount: number;
  chunkCount: number;
  amountTotalMinor: number;
  skippedRowCount: number;
  /** Stable per file and mapping, so a retried import resolves to the same one. */
  idempotencyKey: string;
}

export interface UploadDeps {
  fetch: typeof fetch;
  /** The chunk's exact JSON body and its SHA-256, from the parser worker. */
  chunk(index: number): Promise<{ body: string; sha256: string } | null>;
  isOnline(): boolean;
  /** Resolves when the browser is back online. */
  waitForOnline(): Promise<void>;
  sleep(ms: number): Promise<void>;
  onEvent(event: UploadEvent): void;
}

export type UploadResult = { ok: true; importId: string; rowCount: number } | { ok: false; failure: UploadFailure };

/** Two chunks in flight; three retries per request with 1 s, 2 s, 4 s back-off (04-screens §4). */
export const CHUNKS_IN_FLIGHT = 2;
const RETRIES = 3;
const BACKOFF_MS = 1_000;

class UploadError extends Error {
  constructor(readonly failure: UploadFailure) {
    super(failure.kind);
  }
}

interface JsonAnswer {
  status: number;
  body: Record<string, unknown>;
}

function failureFor(answer: JsonAnswer): UploadFailure {
  const code = typeof answer.body.code === "string" ? answer.body.code : String(answer.status);
  if (code === "PERIOD_CLOSED") {
    return { kind: "period_closed" };
  }
  if (code === "QUOTA_EXCEEDED") {
    return { kind: "quota" };
  }
  if (answer.status === 503) {
    return { kind: "unavailable" };
  }
  return { kind: "rejected", code };
}

/** Retries network errors, 429 and 5xx; waits for the connection to come back instead of burning retries offline. */
async function send(deps: UploadDeps, url: string, init: RequestInit): Promise<JsonAnswer> {
  for (let attempt = 0; ; attempt += 1) {
    if (!deps.isOnline()) {
      deps.onEvent({ type: "paused" });
      await deps.waitForOnline();
    }
    let response: Response | null = null;
    try {
      response = await deps.fetch(url, { ...init, credentials: "same-origin" });
    } catch {
      response = null;
    }
    if (response !== null && response.status !== 429 && response.status < 500) {
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: response.status, body };
    }
    if (attempt >= RETRIES) {
      if (response === null) {
        throw new UploadError({ kind: "network" });
      }
      throw new UploadError(response.status === 503 ? { kind: "unavailable" } : { kind: "rejected", code: String(response.status) });
    }
    const retryAfter = Number(response?.headers.get("retry-after") ?? "");
    await deps.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1_000 : BACKOFF_MS * 2 ** attempt);
  }
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function ensureOk(answer: JsonAnswer): Record<string, unknown> {
  if (answer.status >= 200 && answer.status < 300) {
    return answer.body;
  }
  throw new UploadError(failureFor(answer));
}

async function uploadChunks(plan: UploadPlan, deps: UploadDeps, importId: string, received: ReadonlySet<number>): Promise<void> {
  const todo = Array.from({ length: plan.chunkCount }, (_, index) => index).filter((index) => !received.has(index));
  let done = received.size;
  const query = `?orgId=${encodeURIComponent(plan.orgId)}`;
  const worker = async () => {
    for (let next = todo.shift(); next !== undefined; next = todo.shift()) {
      const chunk = await deps.chunk(next);
      if (chunk === null) {
        throw new UploadError({ kind: "rejected", code: "PARSER" });
      }
      deps.onEvent({ type: "uploading", chunk: Math.min(done + 1, plan.chunkCount), total: plan.chunkCount });
      const answer = await send(deps, `/api/imports/${importId}/chunks/${next}${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "Idempotency-Key": chunkIdempotencyKey(importId, next, chunk.sha256) },
        body: chunk.body,
      });
      ensureOk(answer);
      done += 1;
    }
  };
  await Promise.all(Array.from({ length: CHUNKS_IN_FLIGHT }, worker));
}

/** One file from registration to a queued matching job (`complete` → 202). */
export async function uploadStatement(plan: UploadPlan, deps: UploadDeps): Promise<UploadResult> {
  try {
    deps.onEvent({ type: "registering" });
    const registered = ensureOk(
      await send(
        deps,
        "/api/statements",
        json("POST", {
          orgId: plan.orgId,
          insurerId: plan.insurerId,
          period: plan.month,
          originalName: plan.fileName,
          fileKind: plan.fileKind,
          sizeBytes: plan.sizeBytes,
          sha256: plan.sha256,
        }),
      ),
    );
    const fileId = String(registered.fileId);
    const duplicate = registered.duplicate as { uploadedAt: string } | null;
    if (duplicate !== null && typeof duplicate === "object") {
      deps.onEvent({ type: "duplicate", uploadedAt: duplicate.uploadedAt });
    }
    const query = `?orgId=${encodeURIComponent(plan.orgId)}`;
    if (registered.alreadyStored !== true) {
      ensureOk(
        await send(deps, `/api/statements/${fileId}/content${query}`, {
          method: "PUT",
          headers: { "Content-Type": plan.fileKind === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv" },
          body: plan.file,
        }),
      );
    }
    const created = ensureOk(
      await send(
        deps,
        "/api/imports",
        json("POST", {
          orgId: plan.orgId,
          fileId,
          mappingTemplateId: plan.mappingTemplateId,
          encoding: plan.encoding,
          declaredRowCount: plan.rowCount,
          declaredChunkCount: plan.chunkCount,
          declaredAmountMinor: plan.amountTotalMinor,
          skippedRowCount: plan.skippedRowCount,
          idempotencyKey: plan.idempotencyKey,
        }),
      ),
    );
    const importId = String(created.importId);
    // An import that already has all its lines (a resumed upload) goes straight to complete.
    if (!["received", "matching", "ready"].includes(String(created.status))) {
      const received = new Set(Array.isArray(created.receivedChunks) ? created.receivedChunks.filter((index): index is number => typeof index === "number") : []);
      await uploadChunks(plan, deps, importId, received);
    }
    deps.onEvent({ type: "completing" });
    let completed = await send(deps, `/api/imports/${importId}/complete${query}`, { method: "POST" });
    if (completed.body.code === "CHUNKS_MISSING" && Array.isArray(completed.body.missingChunks)) {
      // A chunk the server never confirmed (e.g. lost with a dropped connection): send what is missing once more.
      const missing = new Set(completed.body.missingChunks);
      const held = new Set(Array.from({ length: plan.chunkCount }, (_, index) => index).filter((index) => !missing.has(index)));
      await uploadChunks(plan, deps, importId, held);
      deps.onEvent({ type: "completing" });
      completed = await send(deps, `/api/imports/${importId}/complete${query}`, { method: "POST" });
    }
    if (completed.body.code === "TOTALS_MISMATCH") {
      const declared = completed.body.declared as { rowCount: number; amountMinor: number };
      const received = completed.body.received as { rowCount: number; amountMinor: number };
      return declared.rowCount === received.rowCount
        ? { ok: false, failure: { kind: "totals", field: "amount", server: received.amountMinor, file: declared.amountMinor } }
        : { ok: false, failure: { kind: "totals", field: "rows", server: received.rowCount, file: declared.rowCount } };
    }
    const body = ensureOk(completed);
    return { ok: true, importId, rowCount: typeof body.rowCount === "number" ? body.rowCount : plan.rowCount };
  } catch (error) {
    if (error instanceof UploadError) {
      return { ok: false, failure: error.failure };
    }
    throw error;
  }
}
