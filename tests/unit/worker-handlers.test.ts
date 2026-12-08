import { afterEach, describe, expect, it, vi } from "vitest";

import { handleQueueBatch, handleScheduled } from "@/server/jobs/worker-handlers";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("handleQueueBatch", () => {
  it("retries every message instead of acknowledging it, and logs only the count", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const retryAll = vi.fn();
    handleQueueBatch({ messages: [{ body: { jobId: "secret-payload" } }, { body: {} }], retryAll });

    expect(retryAll).toHaveBeenCalledOnce();
    const line = String(warn.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({ event: "queue.unhandled_batch", count: 2 });
    expect(line).not.toContain("secret-payload");
  });
});

describe("handleScheduled", () => {
  it("logs the cron expression that fired", () => {
    const info = vi.spyOn(console, "log").mockImplementation(() => undefined);
    handleScheduled({ cron: "15 1 * * *" });
    expect(JSON.parse(String(info.mock.calls[0]?.[0]))).toMatchObject({ event: "cron.tick", cron: "15 1 * * *" });
  });
});
