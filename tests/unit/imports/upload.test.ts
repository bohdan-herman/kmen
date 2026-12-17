import { describe, expect, it, vi } from "vitest";

import { type UploadDeps, type UploadEvent, type UploadPlan, uploadStatement } from "@/features/imports/components/upload";

/**
 * The browser side of the ingest protocol against a scripted server: what
 * it sends, how it retries, pauses offline, resends missing chunks and
 * reports failures.
 */

const ORG = "00000000-0000-4000-8000-000000000001";
const FILE = "00000000-0000-4000-8000-0000000000f1";
const IMPORT = "00000000-0000-4000-8000-0000000000a1";
const JOB = "00000000-0000-4000-8000-0000000000b1";

const plan: UploadPlan = {
  orgId: ORG,
  insurerId: "00000000-0000-4000-8000-0000000000b1",
  month: "2026-11",
  fileName: "vypis.csv",
  fileKind: "csv",
  file: new Blob(["a;b\n"]),
  sizeBytes: 4,
  sha256: "a".repeat(64),
  mappingTemplateId: null,
  encoding: "utf-8",
  rowCount: 4_500,
  chunkCount: 3,
  amountTotalMinor: 450_000,
  skippedRowCount: 2,
  idempotencyKey: "00000000-0000-4000-8000-0000000000c1",
};

type Answer = Response | Error;
type Route = (url: string, init: RequestInit) => Answer;

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

/** A server that answers every step successfully unless a test overrides a route. */
function server(overrides: Partial<Record<"register" | "content" | "create" | "chunk" | "complete", Route>> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const routes: Record<string, Route> = {
    register: () => reply(201, { fileId: FILE, status: "uploading", alreadyStored: false, duplicate: null }),
    content: () => reply(200, { status: "stored" }),
    create: () => reply(201, { importId: IMPORT, status: "created", receivedChunks: [] }),
    chunk: () => reply(200, { received: 2_000, duplicate: false }),
    complete: () => reply(202, { jobId: JOB, rowCount: 4_500, amountTotalMinor: 450_000 }),
    ...overrides,
  };
  const route = (url: string): string => {
    if (url === "/api/statements") return "register";
    if (url.includes("/content")) return "content";
    if (url === "/api/imports") return "create";
    if (url.includes("/chunks/")) return "chunk";
    return "complete";
  };
  const fetch = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const handler = routes[route(url)];
    const answer = handler === undefined ? new Error("no route") : handler(url, init);
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

function deps(fetch: typeof globalThis.fetch, extra: Partial<UploadDeps> = {}) {
  const events: UploadEvent[] = [];
  const sleeps: number[] = [];
  const value: UploadDeps = {
    fetch,
    chunk: (index) => Promise.resolve({ body: `{"rows":[${index}]}`, sha256: String(index).repeat(64).slice(0, 64) }),
    isOnline: () => true,
    waitForOnline: () => Promise.resolve(),
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    onEvent: (event) => events.push(event),
    ...extra,
  };
  return { value, events, sleeps };
}

const chunkUrls = (calls: { url: string }[]) => calls.filter((call) => call.url.includes("/chunks/")).map((call) => call.url);

describe("uploadStatement", () => {
  it("registers, sends the bytes, creates the import, sends every chunk with its key and completes", async () => {
    const { fetch, calls } = server();
    const { value, events } = deps(fetch);
    expect(await uploadStatement(plan, value)).toEqual({ ok: true, importId: IMPORT, rowCount: 4_500 });

    expect(calls.map((call) => call.init.method)).toEqual(["POST", "PUT", "POST", "PUT", "PUT", "PUT", "POST"]);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      orgId: ORG,
      insurerId: plan.insurerId,
      period: "2026-11",
      originalName: "vypis.csv",
      fileKind: "csv",
      sizeBytes: 4,
      sha256: plan.sha256,
    });
    expect(calls[1]?.url).toBe(`/api/statements/${FILE}/content?orgId=${ORG}`);
    expect(new Headers(calls[1]?.init.headers).get("content-type")).toBe("text/csv");
    expect(JSON.parse(String(calls[2]?.init.body))).toMatchObject({ declaredRowCount: 4_500, declaredChunkCount: 3, declaredAmountMinor: 450_000, skippedRowCount: 2 });
    expect(chunkUrls(calls).sort()).toEqual([0, 1, 2].map((index) => `/api/imports/${IMPORT}/chunks/${index}?orgId=${ORG}`));
    const chunk0 = calls.find((call) => call.url.includes("/chunks/0"));
    expect(new Headers(chunk0?.init.headers).get("idempotency-key")).toBe(`${IMPORT}:0:${"0".repeat(64)}`);
    expect(calls.every((call) => call.init.credentials === "same-origin")).toBe(true);
    expect(events[0]).toEqual({ type: "registering" });
    expect(events.filter((event) => event.type === "uploading")).toHaveLength(3);
    expect(events.at(-1)).toEqual({ type: "completing" });
  });

  it("skips the bytes of a stored duplicate and the chunks the server already holds", async () => {
    const { fetch, calls } = server({
      register: () => reply(200, { fileId: FILE, status: "stored", alreadyStored: true, duplicate: { uploadedAt: "2026-12-01T08:00:00.000Z", importId: null } }),
      create: () => reply(201, { importId: IMPORT, status: "receiving", receivedChunks: [0, 2] }),
    });
    const { value, events } = deps(fetch);
    expect((await uploadStatement(plan, value)).ok).toBe(true);
    expect(calls.some((call) => call.url.includes("/content"))).toBe(false);
    expect(chunkUrls(calls)).toEqual([`/api/imports/${IMPORT}/chunks/1?orgId=${ORG}`]);
    expect(events).toContainEqual({ type: "duplicate", uploadedAt: "2026-12-01T08:00:00.000Z" });
  });

  it("retries network errors, 429 and 5xx with back-off or Retry-After, then succeeds", async () => {
    let attempts = 0;
    const { fetch } = server({
      complete: () => {
        attempts += 1;
        if (attempts === 1) return new TypeError("Failed to fetch");
        if (attempts === 2) return reply(429, { ok: false, code: "RATE_LIMITED" }, { "Retry-After": "10" });
        if (attempts === 3) return reply(502, {});
        return reply(202, { jobId: JOB, rowCount: 4_500, amountTotalMinor: 450_000 });
      },
    });
    const { value, sleeps } = deps(fetch);
    expect((await uploadStatement(plan, value)).ok).toBe(true);
    expect(sleeps).toEqual([1_000, 10_000, 4_000]);
  });

  it("gives up after three retries with the reason", async () => {
    const offline = deps(server({ create: () => new TypeError("Failed to fetch") }).fetch);
    expect(await uploadStatement(plan, offline.value)).toEqual({ ok: false, failure: { kind: "network" } });
    expect(offline.sleeps).toEqual([1_000, 2_000, 4_000]);
    const down = deps(server({ create: () => reply(503, { ok: false, code: "UNAVAILABLE" }) }).fetch);
    expect(await uploadStatement(plan, down.value)).toEqual({ ok: false, failure: { kind: "unavailable" } });
  });

  it("pauses while the browser is offline instead of spending retries", async () => {
    let online = false;
    const { fetch } = server();
    const { value, events, sleeps } = deps(fetch, {
      isOnline: () => online,
      waitForOnline: () => {
        online = true;
        return Promise.resolve();
      },
    });
    expect((await uploadStatement(plan, value)).ok).toBe(true);
    expect(events).toContainEqual({ type: "paused" });
    expect(sleeps).toEqual([]);
  });

  it("resends only the chunks the server reports missing, once", async () => {
    let completes = 0;
    const { fetch, calls } = server({
      complete: () => {
        completes += 1;
        return completes === 1 ? reply(409, { ok: false, code: "CHUNKS_MISSING", missingChunks: [1] }) : reply(202, { jobId: JOB, rowCount: 4_500, amountTotalMinor: 450_000 });
      },
    });
    const { value } = deps(fetch);
    expect((await uploadStatement(plan, value)).ok).toBe(true);
    expect(chunkUrls(calls).filter((url) => url.includes("/chunks/1"))).toHaveLength(2);
    expect(chunkUrls(calls)).toHaveLength(4);
  });

  it("reports a totals mismatch with the server's and the file's numbers", async () => {
    const amounts = deps(server({ complete: () => reply(422, { ok: false, code: "TOTALS_MISMATCH", declared: { rowCount: 4_500, amountMinor: 450_000 }, received: { rowCount: 4_500, amountMinor: 449_900 } }) }).fetch);
    expect(await uploadStatement(plan, amounts.value)).toEqual({ ok: false, failure: { kind: "totals", field: "amount", server: 449_900, file: 450_000 } });
    const rows = deps(server({ complete: () => reply(422, { ok: false, code: "TOTALS_MISMATCH", declared: { rowCount: 4_500, amountMinor: 450_000 }, received: { rowCount: 4_499, amountMinor: 449_900 } }) }).fetch);
    expect(await uploadStatement(plan, rows.value)).toEqual({ ok: false, failure: { kind: "totals", field: "rows", server: 4_499, file: 4_500 } });
  });

  it("names a closed month and passes other refusals through by code", async () => {
    const closed = deps(server({ create: () => reply(409, { ok: false, code: "PERIOD_CLOSED" }) }).fetch);
    expect(await uploadStatement(plan, closed.value)).toEqual({ ok: false, failure: { kind: "period_closed" } });
    const hash = deps(server({ content: () => reply(422, { ok: false, code: "HASH_MISMATCH" }) }).fetch);
    expect(await uploadStatement(plan, hash.value)).toEqual({ ok: false, failure: { kind: "rejected", code: "HASH_MISMATCH" } });
    const parser = deps(server().fetch, { chunk: () => Promise.resolve(null) });
    expect(await uploadStatement(plan, parser.value)).toEqual({ ok: false, failure: { kind: "rejected", code: "PARSER" } });
  });
});

describe("uploadStatement after a reload", () => {
  it("skips the chunks of an import that already has its lines and only completes it", async () => {
    const { fetch, calls } = server({ create: () => reply(200, { importId: IMPORT, status: "matching", receivedChunks: [0, 1, 2] }) });
    const { value } = deps(fetch);
    expect(await uploadStatement(plan, value)).toEqual({ ok: true, importId: IMPORT, rowCount: 4_500 });
    expect(chunkUrls(calls)).toEqual([]);
  });
});
