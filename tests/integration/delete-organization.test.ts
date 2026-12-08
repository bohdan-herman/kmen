import { describe, expect, it } from "vitest";

import { Prisma } from "@/server/db/generated/client";

import { setupIsolationWorld } from "../support/isolation";

/**
 * Deleting an organisation (owner, through RLS) erases every row it owns —
 * including append-only payout snapshots and audit events, and lines of its
 * periods — and nothing of other tenants (T-PRIV-03).
 */

const h = setupIsolationWorld();

async function countsByTable(orgId: string): Promise<Record<string, number>> {
  const tables = await h.owner().$queryRaw<{ table: string }[]>`
    SELECT c.table_name AS table
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND t.table_type = 'BASE TABLE'
    ORDER BY 1`;
  const counts: Record<string, number> = {};
  for (const { table } of tables) {
    if (!/^[a-z_]+$/.test(table)) {
      throw new Error(`unexpected table name ${table}`);
    }
    const [row] = await h.owner().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ${Prisma.raw(`public."${table}"`)} WHERE org_id = ${orgId}::uuid`;
    counts[table] = row?.n ?? 0;
  }
  return counts;
}

describe("delete organisation", () => {
  it("is refused to managers and advisors and removes everything of the organisation for its owner", async () => {
    const { ownerX, managerX, advisorX, orgX, orgY } = h.world();
    const before = await countsByTable(orgX);
    const yBefore = await countsByTable(orgY);
    expect(Object.values(before).every((n) => n > 0)).toBe(true);

    for (const userId of [managerX, advisorX]) {
      expect(await h.as(userId, orgX, (tx) => tx.organization.deleteMany({ where: { id: orgX } }))).toEqual({ count: 0 });
    }
    expect(await h.as(ownerX, orgX, (tx) => tx.organization.deleteMany({ where: { id: orgX } }))).toEqual({ count: 1 });

    const after = await countsByTable(orgX);
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
    expect(await countsByTable(orgY)).toEqual(yBefore);
  });

  it("is refused for the shared demo organisation even to its owner", async () => {
    const { ownerY, orgY } = h.world();
    await h.owner().$executeRaw`UPDATE public.organizations SET kind = 'demo' WHERE id = ${orgY}::uuid`;
    expect(await h.as(ownerY, orgY, (tx) => tx.organization.deleteMany({ where: { id: orgY } }))).toEqual({ count: 0 });
  });
});
