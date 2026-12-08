import { getDb } from "@/server/db/client";
import { checkDatabase } from "@/server/db/health";

/**
 * Liveness and one database round trip through the runtime role path; no data
 * is read or returned (architecture §9.1).
 */
export async function GET(): Promise<Response> {
  const db = await checkDatabase(getDb());
  return Response.json(
    { ok: db === "up", db, version: process.env.KMEN_BUILD_ID ?? "unknown" },
    { status: db === "up" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
