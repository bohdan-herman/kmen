import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Db } from "@/server/db/client";
import type { PrismaClient } from "@/server/db/generated/client";
import { withUserTx } from "@/server/db/tx";

import { createAppDb, createOwnerDb } from "../support/db";

/**
 * SEC-24 (security re-check 2026-12-15, docs/security/reviews/M9.md): the AI
 * caps count rows of ai_usage, which cascade with their organisation. An owner
 * who deletes an organisation after spending its suggestions also erases them
 * from the per-user daily cap (SEC-06) and from the global monthly spend, so
 * create → spend → delete repeats without limit. FAILS on c0e0d0d.
 */
let owner: PrismaClient;
let app: Db;
let userId: string;
const email = `recheck-sec24-${randomUUID()}@example.com`;

beforeAll(async () => {
  owner = createOwnerDb();
  app = createAppDb();
  userId = (await owner.user.create({ data: { name: "Recheck", email, emailVerified: true }, select: { id: true } })).id;
});

afterAll(async () => {
  await owner.organization.deleteMany({ where: { createdById: userId } });
  await owner.user.deleteMany({ where: { email } });
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

const ctx = (orgId: string | null) => ({ userId, orgId, requestId: `test-${randomUUID()}` });

async function counters(orgId: string | null) {
  return withUserTx(app, ctx(orgId), async (tx) => {
    const [calls] = await tx.$queryRaw<{ n: bigint }[]>`SELECT app.ai_calls_today_by_current_user('mapping_suggestion') AS n`;
    const [spend] = await tx.$queryRaw<{ n: bigint }[]>`SELECT app.ai_spend_this_month_micro_usd() AS n`;
    return { calls: calls?.n ?? 0n, spend: spend?.n ?? 0n };
  });
}

describe("SEC-24 — AI spend outlives the organisation it was spent in", () => {
  it("keeps the user's calls today and the month's spend after the organisation is deleted", async () => {
    const orgId = await withUserTx(app, ctx(null), async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT app.create_organization('Recheck SEC-24 s.r.o.')::text AS id`;
      return row?.id ?? "";
    });
    const before = await counters(orgId);
    await withUserTx(app, ctx(orgId), (tx) =>
      tx.aiUsage.createMany({
        data: [{ orgId, userId, feature: "mapping_suggestion", model: "fake", inputTokens: 1, outputTokens: 1, costMicroUsd: 1_000_000n, stopReason: "end_turn", latencyMs: 1 }],
      }),
    );
    const spent = await counters(orgId);
    expect(spent.calls).toBe(before.calls + 1n);
    await withUserTx(app, ctx(orgId), (tx) => tx.organization.deleteMany({ where: { id: orgId } }));
    const after = await counters(null);
    expect(after.calls).toBe(spent.calls);
    expect(after.spend).toBeGreaterThanOrEqual(spent.spend);
  });
});
