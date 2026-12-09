import type { ChosenMapping, InsurerHint, ParsedStatement, TemplateCandidate } from "@/features/imports/parser";
import { PARSE_TIMEOUT_MS } from "@/features/imports/schemas";
import type { Encoding } from "@/features/imports/schemas";

import type { FromWorker, ToWorker, WorkerFailure } from "../worker/protocol";

/**
 * The page's side of the parser worker (ADR 0008). One worker serves every
 * dropped file; each request waits at most 30 s (T-IN-10) — then the worker
 * is terminated, every pending request fails with `timeout`, and the next
 * request starts a fresh worker that is first given back the files it needs.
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

interface Pending {
  resolve: (message: FromWorker | ParserFailure) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Source {
  file: File;
  context: ParseContext;
  mapping: ChosenMapping | null;
  encoding: Encoding | null;
}

export function createParserClient(createWorker: WorkerFactory = createParserWorker, timeoutMs = PARSE_TIMEOUT_MS): ParserClient {
  let worker: Worker | null = null;
  let generation = 0;
  const pending = new Map<string, Pending>();
  const sources = new Map<string, Source>();
  /** The worker generation that holds each file. */
  const loaded = new Map<string, number>();

  const settle = (key: string, outcome: FromWorker | ParserFailure) => {
    const entry = pending.get(key);
    if (entry !== undefined) {
      clearTimeout(entry.timer);
      pending.delete(key);
      entry.resolve(outcome);
    }
  };

  const restart = () => {
    worker?.terminate();
    worker = null;
    generation += 1;
    for (const key of [...pending.keys()]) {
      settle(key, "timeout");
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

  const ensureWorker = (): Worker => {
    if (worker !== null) {
      return worker;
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
    created.addEventListener("error", () => restart());
    worker = created;
    return created;
  };

  const request = (key: string, message: ToWorker, transfer: Transferable[] = []): Promise<FromWorker | ParserFailure> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => restart(), timeoutMs);
      pending.set(key, { resolve, timer });
      ensureWorker().postMessage(message, transfer);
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
    const sentIn = generation;
    const reply = asParsed(
      await request(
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
  const ensureLoaded = async (id: string): Promise<ParserReply<null>> => {
    const source = sources.get(id);
    if (source === undefined) {
      return { ok: false, code: "internal" };
    }
    if (loaded.get(id) === generation) {
      return { ok: true, value: null };
    }
    const parsed = await sendParse(id, source);
    if (!parsed.ok) {
      return parsed;
    }
    if (source.mapping !== null || source.encoding !== null) {
      const remapped = asParsed(await request(`${id}:file`, { type: "remap", id, mapping: source.mapping, encoding: source.encoding }));
      if (!remapped.ok) {
        return remapped;
      }
    }
    return { ok: true, value: null };
  };

  return {
    parse(id, file, context) {
      const source = { file, context, mapping: null, encoding: null };
      sources.set(id, source);
      return sendParse(id, source);
    },
    async remap(id, mapping, encoding) {
      const ready = await ensureLoaded(id);
      if (!ready.ok) {
        return ready;
      }
      const reply = asParsed(await request(`${id}:file`, { type: "remap", id, mapping, encoding }));
      const source = sources.get(id);
      if (reply.ok && source !== undefined) {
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
      const outcome = await request(`${id}:chunk:${index}`, { type: "chunk", id, index });
      if (typeof outcome === "string") {
        return { ok: false, code: outcome };
      }
      return outcome.type === "chunk" ? { ok: true, value: { body: outcome.body, sha256: outcome.sha256 } } : { ok: false, code: outcome.type === "failed" ? outcome.code : "internal" };
    },
    release(id) {
      sources.delete(id);
      loaded.delete(id);
      worker?.postMessage({ type: "release", id } satisfies ToWorker);
    },
    dispose() {
      restart();
      sources.clear();
      loaded.clear();
    },
  };
}
