import "server-only";

import { errorFields, log } from "../log";
import type { Db } from "./client";
import { enterUserRole } from "./tx";

export type DbStatus = "up" | "down";

/**
 * One round trip that exercises the runtime path without reading any data:
 * log in as `kmen_app`, switch to `kmen_user` inside a transaction and confirm
 * the switch. A broken role grant reports `down` just like an unreachable
 * database.
 */
export async function checkDatabase(db: Db): Promise<DbStatus> {
  try {
    const rows = await db.$transaction(async (tx) => {
      await enterUserRole(tx);
      return tx.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
    });
    return rows[0]?.role === "kmen_user" ? "up" : "down";
  } catch (error) {
    log.warn("db.health_check_failed", errorFields(error));
    return "down";
  }
}
