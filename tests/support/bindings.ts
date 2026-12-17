/**
 * Test doubles for the Worker bindings the server reads (wrangler.jsonc):
 * a Rate Limiting binding that always or never allows, and an in-memory R2
 * bucket with the subset of the API the statement store uses — including
 * R2's SHA-256 integrity check on `put`.
 */
import { createHash } from "node:crypto";

export const allowAll: RateLimit = { limit: () => Promise.resolve({ success: true }) };
export const denyAll: RateLimit = { limit: () => Promise.resolve({ success: false }) };

interface Stored {
  bytes: Uint8Array;
  httpMetadata: R2HTTPMetadata;
  customMetadata: Record<string, string>;
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === "string") return new TextEncoder().encode(value);
  throw new Error("memory bucket: unsupported value");
}

function object(key: string, stored: Stored) {
  return {
    key,
    size: stored.bytes.byteLength,
    httpMetadata: stored.httpMetadata,
    customMetadata: stored.customMetadata,
    body: new Response(stored.bytes.slice()).body,
    arrayBuffer: () => Promise.resolve(stored.bytes.slice().buffer),
  };
}

export class MemoryBucket {
  readonly objects = new Map<string, Stored>();

  put(key: string, value: unknown, options: R2PutOptions = {}): Promise<unknown> {
    const bytes = toBytes(value);
    if (typeof options.sha256 === "string" && createHash("sha256").update(bytes).digest("hex") !== options.sha256) {
      return Promise.reject(new Error("put: The SHA-256 checksum you specified did not match what we received."));
    }
    const httpMetadata = options.httpMetadata instanceof Headers ? {} : (options.httpMetadata ?? {});
    const stored = { bytes, httpMetadata, customMetadata: options.customMetadata ?? {} };
    this.objects.set(key, stored);
    return Promise.resolve(object(key, stored));
  }

  get(key: string): Promise<unknown> {
    const stored = this.objects.get(key);
    return Promise.resolve(stored === undefined ? null : object(key, stored));
  }

  head(key: string): Promise<unknown> {
    const stored = this.objects.get(key);
    return Promise.resolve(stored === undefined ? null : { key, size: stored.bytes.byteLength });
  }

  delete(keys: string | string[]): Promise<void> {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
    return Promise.resolve();
  }

  /** R2 `list` with `prefix`, `delimiter`, `limit` and a numeric cursor (pages of `limit`, default 1,000). */
  list(options: R2ListOptions = {}): Promise<unknown> {
    const prefix = options.prefix ?? "";
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).toSorted();
    const entries: { key?: string; prefix?: string }[] = [];
    const seen = new Set<string>();
    for (const key of keys) {
      const rest = key.slice(prefix.length);
      const cut = options.delimiter === undefined ? -1 : rest.indexOf(options.delimiter);
      if (cut === -1) {
        entries.push({ key });
      } else {
        const common = `${prefix}${rest.slice(0, cut + (options.delimiter?.length ?? 0))}`;
        if (!seen.has(common)) {
          seen.add(common);
          entries.push({ prefix: common });
        }
      }
    }
    const start = Number(options.cursor ?? "0");
    const limit = options.limit ?? 1_000;
    const page = entries.slice(start, start + limit);
    const truncated = start + limit < entries.length;
    return Promise.resolve({
      objects: page.flatMap((entry) => (entry.key === undefined ? [] : [{ key: entry.key }])),
      delimitedPrefixes: page.flatMap((entry) => (entry.prefix === undefined ? [] : [entry.prefix])),
      truncated,
      ...(truncated ? { cursor: String(start + limit) } : {}),
    });
  }

  asBinding(): R2Bucket {
    return this as unknown as R2Bucket;
  }
}

/** The `JOBS` Queue binding: records what was sent; `failNext` makes the next send reject. */
export class FakeQueue {
  readonly sent: unknown[] = [];
  failNext = false;

  send(body: unknown): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error("queue unavailable"));
    }
    this.sent.push(body);
    return Promise.resolve();
  }

  sendBatch(messages: Iterable<{ body: unknown }>): Promise<void> {
    for (const message of messages) this.sent.push(message.body);
    return Promise.resolve();
  }

  asBinding(): Queue {
    return this as unknown as Queue;
  }
}
