import { describe, expect, it, vi } from "vitest";

import { combineSummaries, matchedShare, POLL_LIMIT_MS, pollMatching } from "@/features/imports/components/match-poll";

function clock() {
  let now = 0;
  return { now: () => now, sleep: (ms: number) => Promise.resolve(void (now += ms)) };
}

function answer(status: number, body: unknown = {}, etag = '"v1"'): Response {
  return status === 304 ? new Response(null, { status: 304 }) : Response.json(body, { status, headers: { ETag: etag } });
}

describe("pollMatching", () => {
  it("reports progress, sends the ETag back and resolves with the summary once the import is ready", async () => {
    const time = clock();
    const summary = { totalLines: 10, matchedCount: 9, exceptionCount: 2, groupKeys: ["amount_mismatch"] };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(answer(200, { status: "matching", job: { status: "running", progress: { step: 3, of: 8 } } }))
      .mockResolvedValueOnce(answer(304))
      .mockResolvedValueOnce(answer(200, { status: "ready", job: { status: "succeeded" }, summary }));
    const onProgress = vi.fn();
    const outcome = await pollMatching("org", "imp", { fetch, ...time, onProgress });

    expect(outcome).toEqual({ kind: "ready", summary });
    expect(onProgress).toHaveBeenCalledWith({ step: 3, of: 8 });
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/imports/imp?orgId=org");
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ headers: { "If-None-Match": '"v1"' } });
  });

  it("polls every second at first, then every two seconds, and gives up after a minute", async () => {
    const time = clock();
    const sleep = vi.fn(time.sleep);
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(answer(200, { status: "matching", job: { status: "queued", progress: null } })));
    const outcome = await pollMatching("org", "imp", { fetch, now: time.now, sleep, onProgress: () => undefined });

    expect(outcome).toEqual({ kind: "timeout" });
    expect(sleep.mock.calls.slice(0, 6).map(([ms]) => ms)).toEqual([1_000, 1_000, 1_000, 1_000, 1_000, 2_000]);
    expect(time.now()).toBeGreaterThanOrEqual(POLL_LIMIT_MS);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(33);
  });

  it("reports a failure when the matching job is dead, and rides out network errors", async () => {
    const time = clock();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(answer(503))
      .mockResolvedValueOnce(answer(200, { status: "matching", job: { status: "dead", progress: null } }));
    expect(await pollMatching("org", "imp", { fetch, ...time, onProgress: () => undefined })).toEqual({ kind: "failed" });
  });
});

describe("summaries", () => {
  it("adds lines, matches and exceptions, and counts each inbox group once", () => {
    const total = combineSummaries([
      { totalLines: 1_412, matchedCount: 1_272, exceptionCount: 145, groupKeys: ["missing_payment", "unknown_policy:rule:lip:strip_prefix:LP-"] },
      { totalLines: 618, matchedCount: 615, exceptionCount: 7, groupKeys: ["missing_payment", "unknown_policy:not_in_book"] },
    ]);
    expect(total).toEqual({ totalLines: 2_030, matchedCount: 1_887, exceptionCount: 152, groupKeys: ["missing_payment", "unknown_policy:not_in_book", "unknown_policy:rule:lip:strip_prefix:LP-"] });
    expect(matchedShare({ ...total, totalLines: 0 })).toBe(0);
  });
});
