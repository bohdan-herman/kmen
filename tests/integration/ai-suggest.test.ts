import { describe, expect, it } from "vitest";

import { recordUsage } from "@/features/ai/server/budget";
import { handleSuggestMapping, type SuggestRouteDeps } from "@/features/ai/server/routes";
import { fakeModel } from "@/server/ai/fake-model";
import { type MappingModel, ModelError } from "@/server/ai/model";
import type { MemberContext } from "@/server/auth/context";
import { withUserTx } from "@/server/db/tx";

import { allowAll, denyAll } from "../support/bindings";
import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * `POST /api/ai/suggest-mapping` against Postgres with RLS and a fake model
 * (ADR 0012, T-AI-01…05): who may ask, the masked payload, the caps, the
 * usage rows, and what a refusal or a timeout returns. No network, no key.
 */

const h = setupIsolationWorld();
const APP_URL = "https://kmen.example.dev";
const MODEL = "claude-haiku-5-5";
const HEADERS = ["Číslo smlouvy", "Pojistník", "Provize"];
const ROWS = [["AA-9999999", "Aaaaa Aaa", "1 234,50"]];

function manager(orgId = h.world().orgX): MemberContext {
  return memberCtx(h.world().managerX, orgId, "manager");
}

function deps(overrides: Partial<SuggestRouteDeps> = {}): SuggestRouteDeps {
  const { orgX } = h.world();
  return {
    db: h.db(),
    appUrl: APP_URL,
    enabled: true,
    limit: allowAll,
    monthlyBudgetUsd: 10,
    model: () => fakeModel(MODEL),
    userId: () => Promise.resolve(h.world().managerX),
    member: (orgId) => Promise.resolve(orgId === orgX ? manager() : null),
    ...overrides,
  };
}

function post(body: unknown, origin = APP_URL): Request {
  return new Request(`${APP_URL}/api/ai/suggest-mapping`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

function payload(extra: Record<string, unknown> = {}) {
  return { orgId: h.world().orgX, headers: HEADERS, rows: ROWS, ...extra };
}

async function usageCount(member = manager()): Promise<number> {
  return withUserTx(h.db(), member, (tx) => tx.aiUsage.count({ where: { orgId: member.orgId } }));
}

describe("suggest-mapping route", () => {
  it("returns a suggestion and records one usage row with cost and stop reason", async () => {
    const before = await usageCount();
    const response = await handleSuggestMapping(post(payload()), deps());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({
      status: "suggested",
      suggestion: { columns: [{ index: 0, field: "policyNumber" }, { index: 1, field: "clientName" }, { index: 2, field: "amount" }] },
    });
    expect(await usageCount()).toBe(before + 1);
    const last = await withUserTx(h.db(), manager(), (tx) => tx.aiUsage.findFirstOrThrow({ orderBy: { createdAt: "desc" } }));
    expect(last).toMatchObject({ feature: "mapping_suggestion", model: MODEL, inputTokens: 900, outputTokens: 120, costMicroUsd: 150n, stopReason: "end_turn" });
  });

  it("is 404 for advisors, strangers, another org and when switched off; 403 without our Origin", async () => {
    const { orgX, orgY, advisorX } = h.world();
    const advisor = memberCtx(advisorX, orgX, "advisor");
    expect((await handleSuggestMapping(post(payload()), deps({ member: () => Promise.resolve(advisor) }))).status).toBe(404);
    expect((await handleSuggestMapping(post(payload({ orgId: orgY })), deps())).status).toBe(404);
    expect((await handleSuggestMapping(post(payload()), deps({ enabled: false }))).status).toBe(404);
    expect((await handleSuggestMapping(post(payload()), deps({ userId: () => Promise.resolve(null) }))).status).toBe(401);
    expect((await handleSuggestMapping(post(payload(), "https://evil.example"), deps())).status).toBe(403);
  });

  it("refuses unmasked rows and oversized bodies before any model call", async () => {
    let called = false;
    const spy: MappingModel = { name: MODEL, complete: () => ((called = true), Promise.reject(new Error("must not be called"))) };
    const leaked = await handleSuggestMapping(post(payload({ rows: [["LP-0012345", "Novák Jan", "1 234,50"]] })), deps({ model: () => spy }));
    expect(leaked.status).toBe(422);
    expect(await leaked.json()).toMatchObject({ ok: false, code: "VALIDATION" });
    const huge = await handleSuggestMapping(post(payload({ headers: ["A".repeat(17_000)] })), deps({ model: () => spy }));
    expect(huge.status).toBe(413);
    expect(called).toBe(false);
  });

  it("rate-limits per organisation (RL_AI)", async () => {
    const response = await handleSuggestMapping(post(payload()), deps({ limit: denyAll }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
  });

  it("answers unavailable on a refusal and still records the usage", async () => {
    const before = await usageCount();
    const response = await handleSuggestMapping(post(payload({ headers: ["Refuse this", "Provize", "X"] })), deps());
    expect(await response.json()).toEqual({ status: "unavailable" });
    expect(await usageCount()).toBe(before + 1);
  });

  it("retries once after max_tokens, then gives up; a timeout is 'failed'", async () => {
    let calls = 0;
    const truncating: MappingModel = {
      name: MODEL,
      complete: () => {
        calls += 1;
        return Promise.resolve({ stopReason: "max_tokens", text: '{"columns":[', usage: { inputTokens: 900, outputTokens: 4_000, cacheReadTokens: 0, cacheWriteTokens: 0 }, model: MODEL });
      },
    };
    const before = await usageCount();
    expect(await (await handleSuggestMapping(post(payload()), deps({ model: () => truncating }))).json()).toEqual({ status: "unavailable" });
    expect(calls).toBe(2);
    expect(await usageCount()).toBe(before + 2);

    const timingOut: MappingModel = { name: MODEL, complete: () => Promise.reject(new ModelError("timeout")) };
    expect(await (await handleSuggestMapping(post(payload()), deps({ model: () => timingOut }))).json()).toEqual({ status: "failed" });
  });

  it("rate-limits per user as well as per organisation (SEC-06)", async () => {
    const keys: string[] = [];
    const perUserDenied: RateLimit = { limit: ({ key }) => (keys.push(key), Promise.resolve({ success: !key.startsWith("ai-user:") })) };
    const response = await handleSuggestMapping(post(payload()), deps({ limit: perUserDenied }));
    expect(response.status).toBe(429);
    expect(keys).toEqual([`ai:${h.world().orgX}`, `ai-user:${h.world().managerX}`]);
  });

  it("stops a user at 30 calls a day across organisations, below the organisation's cap (SEC-06)", async () => {
    const { orgX, orgY, managerX } = h.world();
    const record = { model: MODEL, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, costMicroUsd: 1n, stopReason: "end_turn", latencyMs: 1 };
    const inX = await usageCount();
    const byUser = await h.owner().aiUsage.count({ where: { userId: managerX } });
    expect(inX).toBeLessThan(30);
    // The same user's calls in another organisation (written as the owner role: managerX is not a member of Y).
    await h.owner().aiUsage.createMany({ data: Array.from({ length: 30 - byUser }, () => ({ ...record, orgId: orgY, userId: managerX, feature: "mapping_suggestion" })) });
    expect(await (await handleSuggestMapping(post(payload({ orgId: orgX })), deps())).json()).toEqual({ status: "budget", scope: "day" });
    expect(await usageCount()).toBe(inX);
  });

  it("stops at the monthly budget and at 30 suggestions per organisation per day", async () => {
    expect(await (await handleSuggestMapping(post(payload()), deps({ monthlyBudgetUsd: 0.000_001 }))).json()).toEqual({ status: "budget", scope: "month" });

    const used = await usageCount();
    const record = { model: MODEL, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, costMicroUsd: 1n, stopReason: "end_turn", latencyMs: 1 };
    await recordUsage(h.db(), manager(), Array.from({ length: Math.max(0, 30 - used) }, () => record));
    expect(await (await handleSuggestMapping(post(payload()), deps())).json()).toEqual({ status: "budget", scope: "day" });
  });

  it("keeps usage rows to managers of their own organisation (RLS)", async () => {
    const { orgX, orgY, advisorX, ownerY } = h.world();
    expect(await usageCount(memberCtx(advisorX, orgX, "advisor"))).toBe(0);
    // Org Y has usage of its own (the seeded world); none of org X's reaches it.
    expect(await withUserTx(h.db(), memberCtx(ownerY, orgY, "owner"), (tx) => tx.aiUsage.count({ where: { orgId: orgX } }))).toBe(0);
    expect(await usageCount(memberCtx(h.world().managerX, orgY, "owner"))).toBe(0);
  });
});
