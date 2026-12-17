import { describe, expect, it } from "vitest";

import { createParserClient, defaultPoolSize } from "@/features/imports/components/parser-client";
import type { ParsedStatement } from "@/features/imports/parser";
import type { FromWorker, ToWorker } from "@/features/imports/worker/protocol";

/**
 * The page's side of the parser worker with a scripted fake worker: request
 * routing by file and chunk, the 30 s watchdog, and the replay of a file
 * into a fresh worker after a restart.
 */

const STATEMENT = { status: "ready", rowCount: 2 } as unknown as ParsedStatement;

class FakeWorker {
  readonly received: ToWorker[] = [];
  terminated = false;
  private readonly listeners: { message: ((event: MessageEvent<FromWorker>) => void)[]; error: (() => void)[] } = { message: [], error: [] };

  constructor(private readonly answer: (message: ToWorker, worker: FakeWorker) => FromWorker | null) {}

  addEventListener(type: "message" | "error", listener: (event: MessageEvent<FromWorker>) => void): void {
    if (type === "message") this.listeners.message.push(listener);
    else this.listeners.error.push(() => listener(new MessageEvent("error")));
  }

  postMessage(message: ToWorker): void {
    this.received.push(message);
    const reply = this.answer(message, this);
    if (reply !== null) {
      queueMicrotask(() => this.emit(reply));
    }
  }

  emit(message: FromWorker): void {
    for (const listener of this.listeners.message) listener(new MessageEvent("message", { data: message }));
  }

  crash(): void {
    for (const listener of this.listeners.error) listener();
  }

  terminate(): void {
    this.terminated = true;
  }
}

function answering(message: ToWorker): FromWorker | null {
  switch (message.type) {
    case "parse":
    case "remap":
      return { type: "parsed", id: message.id, fileSha256: "f".repeat(64), sizeBytes: 10, statement: STATEMENT };
    case "chunk":
      return { type: "chunk", id: message.id, index: message.index, body: `{"rows":[${message.index}]}`, sha256: "c".repeat(64) };
    case "release":
      return null;
  }
}

function setup(answer: (message: ToWorker, worker: FakeWorker) => FromWorker | null = answering, timeoutMs = 30_000, poolSize = 1) {
  const workers: FakeWorker[] = [];
  const client = createParserClient(
    () => {
      const worker = new FakeWorker(answer);
      workers.push(worker);
      return worker as unknown as Worker;
    },
    timeoutMs,
    poolSize,
  );
  return { client, workers };
}

const file = () => new File(["Smlouva;Provize\nP-1;1,00\n"], "vypis.csv");
const context = { templates: [], insurers: [] };

describe("parser client", () => {
  it("parses, remaps and returns chunks of a file through one worker", async () => {
    const { client, workers } = setup();
    expect(await client.parse("a", file(), context)).toEqual({ ok: true, value: { fileSha256: "f".repeat(64), sizeBytes: 10, statement: STATEMENT } });
    expect((await client.remap("a", null, "windows-1250")).ok).toBe(true);
    expect(await client.chunk("a", 1)).toEqual({ ok: true, value: { body: '{"rows":[1]}', sha256: "c".repeat(64) } });
    expect(workers).toHaveLength(1);
    expect(workers[0]?.received.map((message) => message.type)).toEqual(["parse", "remap", "chunk"]);
    const parse = workers[0]?.received[0];
    expect(parse?.type === "parse" && parse.fileName).toBe("vypis.csv");
  });

  it("passes the worker's failure code through", async () => {
    const { client } = setup((message) => (message.type === "parse" ? { type: "failed", id: message.id, code: "zip_too_large" } : null));
    expect(await client.parse("a", file(), context)).toEqual({ ok: false, code: "zip_too_large" });
  });

  it("times a hung parse out after the limit, terminates the worker and starts a fresh one next time", async () => {
    let hang = true;
    // The production limit is 30 s (PARSE_TIMEOUT_MS); the mechanism is the same with 20 ms.
    const { client, workers } = setup((message) => (hang ? null : answering(message)), 20);
    expect(await client.parse("a", file(), context)).toEqual({ ok: false, code: "timeout" });
    expect(workers[0]?.terminated).toBe(true);
    hang = false;
    expect((await client.parse("b", file(), context)).ok).toBe(true);
    expect(workers).toHaveLength(2);
  });

  it("gives a restarted worker the file back, with its last mapping, before asking for a chunk", async () => {
    const { client, workers } = setup();
    await client.parse("a", file(), context);
    await client.remap("a", null, "windows-1250");
    workers[0]?.crash();
    expect((await client.chunk("a", 0)).ok).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]?.received.map((message) => message.type)).toEqual(["parse", "remap", "chunk"]);
    const remap = workers[1]?.received[1];
    expect(remap?.type === "remap" && remap.encoding).toBe("windows-1250");
  });

  it("forgets a released file", async () => {
    const { client, workers } = setup();
    await client.parse("a", file(), context);
    client.release("a");
    expect(workers[0]?.received.at(-1)).toEqual({ type: "release", id: "a" });
    expect(await client.chunk("a", 0)).toEqual({ ok: false, code: "internal" });
  });

  it("reads two files at once in two workers and keeps each file with its own worker", async () => {
    const { client, workers } = setup(answering, 30_000, 2);
    expect(client.lanes).toBe(2);
    const [a, b] = await Promise.all([client.parse("a", file(), context), client.parse("b", file(), context)]);
    expect(a.ok && b.ok).toBe(true);
    expect(workers).toHaveLength(2);
    await client.chunk("b", 0);
    await client.chunk("a", 0);
    client.release("b");
    expect(workers[0]?.received).toEqual([expect.objectContaining({ type: "parse", id: "a" }), { type: "chunk", id: "a", index: 0 }]);
    expect(workers[1]?.received).toEqual([expect.objectContaining({ type: "parse", id: "b" }), { type: "chunk", id: "b", index: 0 }, { type: "release", id: "b" }]);
  });

  it("gives the next file to the worker that is free", async () => {
    const { client, workers } = setup(answering, 30_000, 2);
    await client.parse("a", file(), context);
    await client.parse("b", file(), context);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.received.map((message) => message.id)).toEqual(["a", "b"]);
  });

  it("times out only the files of the worker that hung", async () => {
    const { client, workers } = setup((message, worker) => (worker === workers[0] ? null : answering(message)), 20, 2);
    const [a, b] = await Promise.all([client.parse("a", file(), context), client.parse("b", file(), context)]);
    expect(a).toEqual({ ok: false, code: "timeout" });
    expect(b.ok).toBe(true);
    expect(workers[0]?.terminated).toBe(true);
    expect(workers[1]?.terminated).toBe(false);
  });

  it("starts every worker ahead of the first file when warmed", () => {
    const { client, workers } = setup(answering, 30_000, 2);
    client.warm();
    client.warm();
    expect(workers).toHaveLength(2);
    expect(workers.every((worker) => worker.received.length === 0)).toBe(true);
  });
});

describe("parser pool size", () => {
  it.each([
    [undefined, 1],
    [1, 1],
    [2, 1],
    [3, 2],
    [16, 2],
  ])("is %s cores → %i workers", (cores, size) => {
    expect(defaultPoolSize(cores)).toBe(size);
  });
});
