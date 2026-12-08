import { describe, expect, it } from "vitest";

import { Prisma } from "@/server/db/generated/client";
import type { Tx } from "@/server/db/tx";

import { isPermissionDenied } from "../support/errors";
import { ACTORS, actorUserId, setupIsolationWorld } from "../support/isolation";

/**
 * A sweep over the catalog rather than a list: every table in `public` with an
 * `org_id` column, including tables added after this test was written. As
 * every member of org X, claiming org X, org Y or no org, raw SQL must neither
 * see nor touch a single row of org Y.
 */

const h = setupIsolationWorld();

async function orgScopedTables(): Promise<string[]> {
  const rows = await h.owner().$queryRaw<{ table: string }[]>`
    SELECT c.table_name AS table
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND t.table_type = 'BASE TABLE'
    ORDER BY 1`;
  return rows.map((row) => row.table);
}

/** Identifiers come from the catalog, never from input; they are still checked before use. */
function table(name: string): Prisma.Sql {
  if (!/^[a-z_]+$/.test(name)) {
    throw new Error(`unexpected table name ${name}`);
  }
  return Prisma.raw(`public."${name}"`);
}

async function countOrDenied(run: () => Promise<number>): Promise<number | "denied"> {
  try {
    return await run();
  } catch (error) {
    if (isPermissionDenied(error)) {
      return "denied";
    }
    throw error;
  }
}

/**
 * The sweeps run hundreds of rolled-back transactions (actors × claimed orgs ×
 * tables × operations); under a full parallel run they need more than the
 * default 20 s. The assertions are unchanged.
 */
const SWEEP_TIMEOUT_MS = 90_000;

describe("every org-scoped table (catalog sweep)", () => {
  it("covers the tables the isolation specs know about", async () => {
    expect((await orgScopedTables()).length).toBeGreaterThanOrEqual(23);
  });

  it("shows org Y's rows to nobody in org X, whatever org they claim", { timeout: SWEEP_TIMEOUT_MS }, async () => {
    const { orgX, orgY } = h.world();
    const tables = await orgScopedTables();
    for (const actor of ACTORS) {
      for (const claimed of [orgX, orgY, null]) {
        const leaks = await h.as(actorUserId(h.world(), actor), claimed, async (tx: Tx) => {
          const found: string[] = [];
          for (const name of tables) {
            const [row] = await tx.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM ${table(name)} WHERE org_id = ${orgY}::uuid`;
            if ((row?.n ?? 0) > 0) {
              found.push(name);
            }
          }
          return found;
        });
        expect(leaks, `${actor} claiming ${String(claimed)}`).toEqual([]);
      }
    }
  });

  it("lets nobody in org X update or delete org Y's rows, whatever org they claim", { timeout: SWEEP_TIMEOUT_MS }, async () => {
    const { orgX, orgY } = h.world();
    const tables = await orgScopedTables();
    for (const actor of ACTORS) {
      for (const claimed of [orgX, orgY]) {
        for (const name of tables) {
          const updated = await countOrDenied(() =>
            h.attempt(actorUserId(h.world(), actor), claimed, (tx) =>
              tx.$executeRaw`UPDATE ${table(name)} SET org_id = org_id WHERE org_id = ${orgY}::uuid`,
            ).then((outcome) => {
              if (!outcome.ok) {
                throw outcome.error;
              }
              return outcome.value;
            }),
          );
          const deleted = await countOrDenied(() =>
            h.attempt(actorUserId(h.world(), actor), claimed, (tx) =>
              tx.$executeRaw`DELETE FROM ${table(name)} WHERE org_id = ${orgY}::uuid`,
            ).then((outcome) => {
              if (!outcome.ok) {
                throw outcome.error;
              }
              return outcome.value;
            }),
          );
          expect([0, "denied"], `${actor} updating ${name}`).toContain(updated);
          expect([0, "denied"], `${actor} deleting ${name}`).toContain(deleted);
        }
      }
    }
  });
});
