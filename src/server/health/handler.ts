import "server-only";

import type { DbStatus } from "../db/health";
import { secretsEqual } from "../security/constant-time";

/** Request header that carries the deep-check token (architecture §9.1). */
export const HEALTH_TOKEN_HEADER = "x-health-token";

export interface HealthDependencies {
  version: string;
  /** The configured token, or undefined when deep checks are not enabled here. */
  expectedToken: () => string | undefined;
  checkDatabase: () => Promise<DbStatus>;
}

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * `GET /api/health`.
 *
 * Without the token header it reports Worker liveness only and never touches
 * the database, so public pingers cannot keep Neon from scaling to zero
 * (T-DOS-03). With a valid token it also checks the database through
 * Hyperdrive and the RLS path. A wrong token, or a token sent where none is
 * configured, gets 401 without any database work.
 */
export async function handleHealthRequest(request: Request, deps: HealthDependencies): Promise<Response> {
  const presented = request.headers.get(HEALTH_TOKEN_HEADER);
  if (presented === null) {
    return Response.json({ ok: true, version: deps.version }, { headers: NO_STORE });
  }
  const expected = deps.expectedToken();
  if (expected === undefined || !(await secretsEqual(presented, expected))) {
    return Response.json({ ok: false }, { status: 401, headers: NO_STORE });
  }
  const db = await deps.checkDatabase();
  return Response.json(
    { ok: db === "up", db, version: deps.version },
    { status: db === "up" ? 200 : 503, headers: NO_STORE },
  );
}
