import "server-only";

import { errorFields, log } from "../log";
import type { Db } from "./client";
import { enterUserRole } from "./tx";

export type DbStatus = "up" | "down";

/**
 * One transaction that exercises the runtime path without reading any data:
 * log in as `kmen_app`, switch to `kmen_user`, and count the organisations
 * RLS lets a request without a user see — which must be none. A broken role
 * grant, missing table privileges or a policy that lets rows through all
 * report `down`, just like an unreachable database.
 */
export async function checkDatabase(db: Db): Promise<DbStatus> {
  try {
    const rows = await db.$transaction(async (tx) => {
      await enterUserRole(tx);
      return tx.$queryRaw<{ role: string; visible: number }[]>`
        SELECT current_user AS role, (SELECT count(*) FROM public.organizations)::int AS visible`;
    });
    return rows[0]?.role === "kmen_user" && rows[0].visible === 0 ? "up" : "down";
  } catch (error) {
    log.warn("db.health_check_failed", errorFields(error));
    return "down";
  }
}
