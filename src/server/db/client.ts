import "server-only";

import { cache } from "react";

import { getServerEnv } from "../env";
import { createDb, type Db } from "./create";

export { createDb, type Db };

/**
 * The request's client, connected through Hyperdrive as `kmen_app`.
 * `cache` reuses it within one Server Component render; route handlers get a
 * fresh one per call. Every user-scoped query must still go through
 * `withUserTx` — outside it, `kmen_app` has no domain privileges.
 */
export const getDb = cache((): Db => createDb(getServerEnv().HYPERDRIVE.connectionString));
