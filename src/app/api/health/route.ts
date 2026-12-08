import { getDb } from "@/server/db/client";
import { checkDatabase } from "@/server/db/health";
import { getServerEnv } from "@/server/env";
import { handleHealthRequest } from "@/server/health/handler";

/** Liveness for everyone; the database check only with the deploy's token (architecture §9.1). */
export async function GET(request: Request): Promise<Response> {
  return handleHealthRequest(request, {
    version: process.env.KMEN_BUILD_ID ?? "unknown",
    expectedToken: () => getServerEnv().HEALTH_CHECK_TOKEN,
    checkDatabase: () => checkDatabase(getDb()),
  });
}
