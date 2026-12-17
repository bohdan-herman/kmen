import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "./generated/client";

export type Db = PrismaClient;

/**
 * A new client per request or per queue invocation (ADR 0003). `maxUses: 1`
 * closes each socket after one use: a Worker must not carry I/O objects from
 * one request into the next, and Hyperdrive already pools the real
 * connections to Postgres.
 *
 * No `server-only` import and no Next.js APIs: the queue and cron handlers
 * (worker.ts) build their client here, outside a Next.js request.
 */
export function createDb(connectionString: string): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, maxUses: 1 }) });
}
