import "server-only";

import { anthropicModel } from "@/server/ai/anthropic-model";
import { getAiEnv } from "@/server/ai/env";
import { fakeModel } from "@/server/ai/fake-model";
import { isPricedModel } from "@/server/ai/pricing";
import { getMembership, getRequestContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";

import type { SuggestRouteDeps } from "./routes";

/** The production wiring of the suggestion route (fake model only outside production, env.ts). */
export function suggestRouteDeps(): SuggestRouteDeps {
  const env = getAiEnv();
  return {
    db: getDb(),
    appUrl: getServerEnv().APP_URL,
    // An unpriced model would make the budget meaningless: treat it as switched off.
    enabled: env.AI_MAPPING_ENABLED === "true" && isPricedModel(env.AI_MODEL),
    limit: env.RL_AI,
    monthlyBudgetUsd: env.AI_MONTHLY_BUDGET_USD,
    model: () => (env.AI_PROVIDER === "fake" ? fakeModel(env.AI_MODEL) : anthropicModel(env)),
    userId: async () => (await getRequestContext())?.userId ?? null,
    member: getMembership,
  };
}
