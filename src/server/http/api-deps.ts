import "server-only";

import { getMembership, getRequestContext } from "../auth/context";
import { getDb } from "../db/client";
import { getServerEnv } from "../env";
import type { ApiDeps } from "./api-gate";

/** The production wiring of the route handlers' dependencies. */
export function apiDeps(): ApiDeps {
  const env = getServerEnv();
  return {
    db: getDb(),
    appUrl: env.APP_URL,
    ingestLimit: env.RL_INGEST,
    store: env.STATEMENTS,
    jobs: env.JOBS,
    userId: async () => (await getRequestContext())?.userId ?? null,
    member: getMembership,
  };
}
