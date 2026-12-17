import type { ChosenMapping, InsurerHint, ParsedStatement, TemplateCandidate } from "@/features/imports/parser";
import { PARSE_TIMEOUT_MS } from "@/features/imports/schemas";
import type { Encoding } from "@/features/imports/schemas";

import type { FromWorker, ToWorker, WorkerFailure } from "../worker/protocol";

/**
 * The page's side of the parser workers (ADR 0008). A small pool of workers
 * reads dropped files side by side; a file stays with the worker that read
 * it, so its re-mapping and chunks need no re-read. Each request waits at
 * most 30 s (T-IN-10) — then that worker is terminated, every request pending
 * on it fails with `timeout`, and the next request for one of its files
 * starts a fresh worker that is first given back the file.
 */
export type ParserFailure = WorkerFailure | "timeout";

export type ParserReply<T> = { ok: true; value: T } | { ok: false; code: ParserFailure };

export interface ParsedFile {
  fileSha256: string;
  sizeBytes: number;
  statement: ParsedStatement;
}

export interface ParseContext {
  templates: TemplateCandidate[];
  insurers: InsurerHint[];
}

export interface ParserClient {
  /** How many files can be read at once: one per worker. */
  readonly lanes: number;
  /** Starts the workers ahead of the first file (the picker is opening). */
  warm(): void;
  parse(id: string, file: File, context: ParseContext): Promise<ParserReply<ParsedFile>>;
  remap(id: string, mapping: ChosenMapping | null, encoding: Encoding | null): Promise<ParserReply<ParsedFile>>;
  chunk(id: string, index: number): Promise<ParserReply<{ body: string; sha256: string }>>;
  release(id: string): void;
  dispose(): void;
}

export type WorkerFactory = () => Worker;

export function createParserWorker(): Worker {
  return new Worker(new URL("../worker/parser.worker.ts", import.meta.url), { type: "module", name: "statement-parser" });
}

/** Two workers at most, and never more than the cores left beside the page's own thread. */
export function defaultPoolSize(cores: number | undefined): number {
  return Math.min(2, Math.max(1, (cores ?? 1) - 1));
}

interface Pending {
  resolve: (message: FromWorker | ParserFailure) => void;
  timer: ReturnType<typeof setTimeout>;
  slot: number;
}

interface Source {
  file: File;
  context: ParseContext;
  mapping: ChosenMapping | null;
  encoding: Encoding | null;
  /** The pool slot whose worker reads this file. */
  slot: number;
}

interface Slot {
  worker: Worker | null;
  generation: number;
  /** Files this slot's worker is reading now. */
  parsing: number;
}

export function createParserClient(
  createWorker: WorkerFactory = createParserWorker,
  timeoutMs = PARSE_TIMEOUT_MS,
  poolSize = defaultPoolSize(typeof navigator === "undefined" ? undefined : navigator.hardwareConcurrency),
): ParserClient {
  const slots: Slot[] = Array.from({ length: poolSize }, () => ({ worker: null, generation: 0, parsing: 0 }));
  const pending = new Map<string, Pending>();
  const sources = new Map<string, Source>();
  /** The worker generation of its slot that holds each file. */
  const loaded = new Map<string, number>();

  const slotAt = (index: number): Slot => {
    const slot = slots[index];
    if (slot === undefined) {
      throw new RangeError(`no parser slot ${index}`);
    }
    return slot;
  };

  const settle = (key: string, outcome: FromWorker | ParserFailure) => {
    const entry = pending.get(key);
    if (entry !== undefined) {
      clearTimeout(entry.timer);
      pending.delete(key);
      entry.resolve(outcome);
    }
  };

  const restart = (index: number) => {
    const slot = slotAt(index);
    slot.worker?.terminate();
    slot.worker = null;
    slot.generation += 1;
    for (const [key, entry] of [...pending]) {
      if (entry.slot === index) {
        settle(key, "timeout");
      }
    }
  };

  const keyOf = (message: FromWorker): string | null => {
    switch (message.type) {
      case "parsed":
      case "failed":
        return `${message.id}:file`;
      case "chunk":
        return `${message.id}:chunk:${message.index}`;
      case "progress":
        return null;
    }
  };

  const ensureWorker = (index: number): Worker => {
    const slot = slotAt(index);
    if (slot.worker !== null) {
      return slot.worker;
    }
    const created = createWorker();
    created.addEventListener("message", (event: MessageEvent<FromWorker>) => {
      const key = keyOf(event.data);
      if (key === null) {
        return;
      }
      // A failure answers whichever request for that file is waiting.
      if (event.data.type === "failed") {
        for (const waiting of [...pending.keys()].filter((candidate) => candidate.startsWith(`${event.data.id}:`))) {
          settle(waiting, event.data);
        }
        return;
      }
      settle(key, event.data);
    });
    created.addEventListener("error", () => restart(index));
    slot.worker = created;
    return created;
  };

  /** The slot reading the fewest files (the lowest on a tie), for a new file. */
  const leastBusy = (): number => {
    const parsing = slots.map((slot) => slot.parsing);
    return parsing.indexOf(Math.min(...parsing));
  };

  const request = (slot: number, key: string, message: ToWorker, transfer: Transferable[] = []): Promise<FromWorker | ParserFailure> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => restart(slot), timeoutMs);
      pending.set(key, { resolve, timer, slot });
      ensureWorker(slot).postMessage(message, transfer);
    });

  const asParsed = (outcome: FromWorker | ParserFailure): ParserReply<ParsedFile> => {
    if (typeof outcome === "string") {
      return { ok: false, code: outcome };
    }
    if (outcome.type === "parsed") {
      return { ok: true, value: { fileSha256: outcome.fileSha256, sizeBytes: outcome.sizeBytes, statement: outcome.statement } };
    }
    return { ok: false, code: outcome.type === "failed" ? outcome.code : "internal" };
  };

  const sendParse = async (id: string, source: Source): Promise<ParserReply<ParsedFile>> => {
    const bytes = await source.file.arrayBuffer();
    const sentIn = slotAt(source.slot).generation;
    const reply = asParsed(
      await request(
        source.slot,
        `${id}:file`,
        { type: "parse", id, bytes, fileName: source.file.name, templates: source.context.templates, insurers: source.context.insurers },
        [bytes],
      ),
    );
    if (reply.ok) {
      loaded.set(id, sentIn);
    }
    return reply;
  };

  /** After a restart the new worker has no files: give it this one back, as it was last read. */
  const ensureLoaded = async (id: string): Promise<ParserReply<Source>> => {
    const source = sources.get(id);
    if (source === undefined) {
      return { ok: false, code: "internal" };
    }
    if (loaded.get(id) === slotAt(source.slot).generation) {
      return { ok: true, value: source };
    }
    const parsed = await sendParse(id, source);
    if (!parsed.ok) {
      return parsed;
    }
    if (source.mapping !== null || source.encoding !== null) {
      const remapped = asParsed(await request(source.slot, `${id}:file`, { type: "remap", id, mapping: source.mapping, encoding: source.encoding }));
      if (!remapped.ok) {
        return remapped;
      }
    }
    return { ok: true, value: source };
  };

  return {
    lanes: slots.length,
    warm() {
      slots.forEach((_slot, index) => ensureWorker(index));
    },
    async parse(id, file, context) {
      const source = { file, context, mapping: null, encoding: null, slot: leastBusy() };
      sources.set(id, source);
      const slot = slotAt(source.slot);
      slot.parsing += 1;
      try {
        return await sendParse(id, source);
      } finally {
        slot.parsing -= 1;
      }
    },
    async remap(id, mapping, encoding) {
      const ready = await ensureLoaded(id);
      if (!ready.ok) {
        return ready;
      }
      const source = ready.value;
      const reply = asParsed(await request(source.slot, `${id}:file`, { type: "remap", id, mapping, encoding }));
      if (reply.ok) {
        source.mapping = mapping;
        source.encoding = encoding;
      }
      return reply;
    },
    async chunk(id, index) {
      const ready = await ensureLoaded(id);
      if (!ready.ok) {
        return ready;
      }
      const outcome = await request(ready.value.slot, `${id}:chunk:${index}`, { type: "chunk", id, index });
      if (typeof outcome === "string") {
        return { ok: false, code: outcome };
      }
      return outcome.type === "chunk" ? { ok: true, value: { body: outcome.body, sha256: outcome.sha256 } } : { ok: false, code: outcome.type === "failed" ? outcome.code : "internal" };
    },
    release(id) {
      const source = sources.get(id);
      sources.delete(id);
      loaded.delete(id);
      if (source !== undefined) {
        slotAt(source.slot).worker?.postMessage({ type: "release", id } satisfies ToWorker);
      }
    },
    dispose() {
      slots.forEach((_slot, index) => restart(index));
      sources.clear();
      loaded.clear();
    },
  };
}
