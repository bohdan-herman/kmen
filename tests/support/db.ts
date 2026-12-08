import { PrismaPg } from "@prisma/adapter-pg";
import { z } from "zod";

import { PrismaClient } from "@/server/db/generated/client";

const postgresUrl = z.string().regex(/^postgres(ql)?:\/\//, "expected a postgres:// URL");

/** Reads a URL only when a test needs it, so the invariants can run with the owner URL alone. */
function url(name: "DATABASE_URL_OWNER" | "DATABASE_URL_APP"): string {
  return postgresUrl.parse(process.env[name], { error: () => `${name} is missing or not a postgres:// URL` });
}

/** Owner (superuser locally and in CI): fixtures and catalog checks only. */
export function createOwnerDb(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url("DATABASE_URL_OWNER") }) });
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
