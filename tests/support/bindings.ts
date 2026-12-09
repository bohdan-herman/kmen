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
