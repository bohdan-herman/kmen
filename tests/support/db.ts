import { PrismaPg } from "@prisma/adapter-pg";
import { z } from "zod";

import { PrismaClient } from "@/server/db/generated/client";

const postgresUrl = z.string().regex(/^postgres(ql)?:\/\//, "expected a postgres:// URL");

/**
 * The documented owner URL carries `sslmode=require&sslaccept=strict`: that is
 * what the Prisma CLI enforces (it ignores `verify-full` and would connect in
 * plain text). node-postgres reads the same URL in the tests; it treats
 * `require` as `verify-full` today and will weaken it in pg v9, so the tests
 * ask for `verify-full` explicitly and drop Prisma's own parameter.
 */
export function forNodePostgres(connectionString: string): string {
  const url = new URL(connectionString);
  if (["prefer", "require", "verify-ca"].includes(url.searchParams.get("sslmode") ?? "")) {
    url.searchParams.set("sslmode", "verify-full");
  }
  url.searchParams.delete("sslaccept");
  return url.toString();
}

/** Reads a URL only when a test needs it, so the invariants can run with the owner URL alone. */
function url(name: "DATABASE_URL_OWNER" | "DATABASE_URL_APP"): string {
  return forNodePostgres(postgresUrl.parse(process.env[name], { error: () => `${name} is missing or not a postgres:// URL` }));
}

/**
 * Test files run in parallel against one Postgres (100 connections by
 * default), so every test client keeps a small pool.
 */
const POOL_PER_CLIENT = 3;

/** Owner (superuser locally and in CI): fixtures and catalog checks only. */
export function createOwnerDb(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url("DATABASE_URL_OWNER"), max: POOL_PER_CLIENT }),
  });
}

/** `kmen_app` the way the Worker uses it (one socket per query), with a small pool. */
export function createAppDb(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url("DATABASE_URL_APP"), maxUses: 1, max: POOL_PER_CLIENT }),
  });
}

/** The runtime login role `kmen_app`, as the Worker reaches Postgres. */
export function appDatabaseUrl(): string {
  return url("DATABASE_URL_APP");
}

/**
 * `kmen_app` over a small pool that keeps its connections, the way Hyperdrive
 * hands one physical connection to request after request.
 */
export function createPooledAppDb(max: number): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url("DATABASE_URL_APP"), max }) });
}
