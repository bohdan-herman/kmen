import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/server/db/create";
import { consumeBatch, isDeadLetterQueue, PermanentJobError, type QueueMessage } from "@/server/jobs/consumer";
import type { JobEnv } from "@/server/jobs/env";
import { retryDelaySeconds } from "@/server/jobs/messages";
import * as runs from "@/server/jobs/runs";

vi.mock("@/server/jobs/runs", () => ({
  claimJob: vi.fn(),
  finishJob: vi.fn(() => Promise.resolve()),
  failJob: vi.fn(() => Promise.resolve()),
  markJobDead: vi.fn(() => Promise.resolve()),
  reportProgress: vi.fn(() => Promise.resolve()),
}));

const db = {} as Db;
const env = {} as JobEnv;

function message(body: unknown, attempts = 1) {
  const ack = vi.fn<() => void>();
  const retry = vi.fn<(options?: { delaySeconds?: number }) => void>();
  const delivered: QueueMessage = { body, attempts, ack, retry };
  return Object.assign(delivered, { ack, retry });
}

function job() {
  return { jobId: randomUUID(), type: "match_import" as const, orgId: randomUUID(), actorUserId: randomUUID() };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("retryDelaySeconds", () => {
  it("doubles from 30 s and caps at 15 minutes", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(retryDelaySeconds)).toEqual([30, 60, 120, 240, 480, 900, 900]);
  });
});

describe("consumeBatch", () => {
  it("runs the handler as the job's actor, stores its result and acknowledges", async () => {
    const body = job();
    vi.mocked(runs.claimJob).mockResolvedValue({ type: "match_import", payload: { importId: "x" }, attempts: 1 });
    const handler = vi.fn(() => Promise.resolve({ done: 3 }));
    const m = message(body);
    await consumeBatch({ queue: "kmen-jobs", messages: [m] }, { db, env, handlers: { match_import: handler } });

    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ jobId: body.jobId, payload: { importId: "x" }, ctx: { userId: body.actorUserId, orgId: body.orgId, requestId: `job:${body.jobId}` } }));
    expect(runs.finishJob).toHaveBeenCalledWith(db, body, { done: 3 });
    expect(m.ack).toHaveBeenCalledOnce();
    expect(m.retry).not.toHaveBeenCalled();
  });

  it("acknowledges a redelivered message whose job is already running or finished, without running it", async () => {
    vi.mocked(runs.claimJob).mockResolvedValue(null);
    const handler = vi.fn();
    const m = message(job(), 2);
    await consumeBatch({ queue: "kmen-jobs", messages: [m] }, { db, env, handlers: { match_import: handler } });
    expect(handler).not.toHaveBeenCalled();
    expect(m.ack).toHaveBeenCalledOnce();
  });

  it("records a failure with a code (never the message) and retries with backoff", async () => {
    const body = job();
    vi.mocked(runs.claimJob).mockResolvedValue({ type: "match_import", payload: {}, attempts: 3 });
    const m = message(body, 3);
    const failure = Object.assign(new Error("client Nováková Jana not found"), { code: "P2025" });
    await consumeBatch({ queue: "kmen-jobs", messages: [m] }, { db, env, handlers: { match_import: () => Promise.reject(failure) } });
    expect(runs.failJob).toHaveBeenCalledWith(db, body, "P2025");
    expect(m.retry).toHaveBeenCalledWith({ delaySeconds: 120 });
    expect(m.ack).not.toHaveBeenCalled();
    const logged = vi.mocked(console.warn).mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).not.toContain("Nováková");
  });

  it("marks the job dead at once on a permanent error", async () => {
    const body = job();
    vi.mocked(runs.claimJob).mockResolvedValue({ type: "match_import", payload: {}, attempts: 1 });
    const m = message(body);
    await consumeBatch({ queue: "kmen-jobs", messages: [m] }, { db, env, handlers: { match_import: () => Promise.reject(new PermanentJobError("import_not_found")) } });
    expect(runs.markJobDead).toHaveBeenCalledWith(db, body, "import_not_found");
    expect(m.ack).toHaveBeenCalledOnce();
  });

  it("buries a job whose type has no handler", async () => {
    const body = job();
    vi.mocked(runs.claimJob).mockResolvedValue({ type: "match_import", payload: {}, attempts: 1 });
    const m = message(body);
    await consumeBatch({ queue: "kmen-jobs", messages: [m] }, { db, env, handlers: {} });
    expect(runs.markJobDead).toHaveBeenCalledWith(db, body, "no_handler");
    expect(m.ack).toHaveBeenCalledOnce();
  });

  it("acknowledges malformed messages instead of retrying them forever", async () => {
    const m = message({ jobId: "not-a-uuid", type: "match_import", extra: "row data" });
    await consumeBatch({ queue: "kmen-jobs", messages: [m] }, { db, env, handlers: {} });
    expect(runs.claimJob).not.toHaveBeenCalled();
    expect(m.ack).toHaveBeenCalledOnce();
  });

  it("retries one message when the database is unreachable and still processes the others", async () => {
    const ok = job();
    vi.mocked(runs.claimJob).mockRejectedValueOnce(new Error("connect ECONNREFUSED")).mockResolvedValueOnce(null);
    const first = message(job());
    const second = message(ok);
    await consumeBatch({ queue: "kmen-jobs", messages: [first, second] }, { db, env, handlers: {} });
    expect(first.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    expect(second.ack).toHaveBeenCalledOnce();
  });

  it("marks dead letters dead and acknowledges them", async () => {
    const body = job();
    const m = message(body, 6);
    await consumeBatch({ queue: "kmen-jobs-dlq", messages: [m] }, { db, env, handlers: {} });
    expect(runs.markJobDead).toHaveBeenCalledWith(db, body, "retries_exhausted");
    expect(runs.claimJob).not.toHaveBeenCalled();
    expect(m.ack).toHaveBeenCalledOnce();
  });

  it("knows the dead-letter queues of both environments", () => {
    expect(isDeadLetterQueue("kmen-jobs-dlq")).toBe(true);
    expect(isDeadLetterQueue("kmen-jobs-preview-dlq")).toBe(true);
    expect(isDeadLetterQueue("kmen-jobs")).toBe(false);
  });
});
