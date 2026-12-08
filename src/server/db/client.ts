import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { cache } from "react";

import { getServerEnv } from "../env";
import { PrismaClient } from "./generated/client";

export type Db = PrismaClient;

/**
 * A new client per request (ADR 0003). `maxUses: 1` closes each socket after
 * one use: a Worker must not carry I/O objects from one request into the next,
 * and Hyperdrive already pools the real connections to Postgres.
 */
export function createDb(connectionString: string): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, maxUses: 1 }) });
}

/**
 * The request's client, connected through Hyperdrive as `kmen_app`.
 * `cache` reuses it within one Server Component render; route handlers get a
 * fresh one per call. Every user-scoped query must still go through
 * `withUserTx` — outside it, `kmen_app` has no domain privileges.
 */
export const getDb = cache((): Db => createDb(getServerEnv().HYPERDRIVE.connectionString));
