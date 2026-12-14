import "server-only";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";

/** ADR 0012: at most 30 suggestions per organisation per Prague calendar day. */
export const DAILY_SUGGESTIONS_PER_ORG = 30;
/** SEC-06: and at most 30 model calls per user per day, across their organisations. */
export const DAILY_SUGGESTIONS_PER_USER = 30;
export const AI_FEATURE = "mapping_suggestion";

export type BudgetCheck = { ok: true } | { ok: false; scope: "day" | "month" };

/**
 * Checks the caps before a call: the organisation's suggestions today (RLS:
 * managers read their own org's usage), the user's calls today across
 * organisations (`app.ai_calls_today_by_current_user()`) and the global spend
 * this month (`app.ai_spend_this_month_micro_usd()`); the functions return
 * one number each. Concurrent calls can overshoot by the RL_AI burst (10 per
 * minute per organisation and per user); the Anthropic Console spend limit is
 * the hard backstop.
 */
export async function checkBudget(db: Db, member: MemberContext, monthlyBudgetUsd: number): Promise<BudgetCheck> {
  return withUserTx(db, member, async (tx) => {
    const [today, byUser, month] = await Promise.all([
      tx.$queryRaw<{ count: bigint }[]>`
        SELECT count(*)::bigint AS count FROM public.ai_usage
        WHERE org_id = ${member.orgId}::uuid AND feature = ${AI_FEATURE}
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Europe/Prague') AT TIME ZONE 'Europe/Prague')`,
      tx.$queryRaw<{ count: bigint }[]>`SELECT app.ai_calls_today_by_current_user(${AI_FEATURE}) AS count`,
      tx.$queryRaw<{ spent: bigint }[]>`SELECT app.ai_spend_this_month_micro_usd() AS spent`,
    ]);
    if ((month[0]?.spent ?? 0n) >= BigInt(Math.round(monthlyBudgetUsd * 1_000_000))) {
      return { ok: false, scope: "month" };
    }
    if ((today[0]?.count ?? 0n) >= BigInt(DAILY_SUGGESTIONS_PER_ORG) || (byUser[0]?.count ?? 0n) >= BigInt(DAILY_SUGGESTIONS_PER_USER)) {
      return { ok: false, scope: "day" };
    }
    return { ok: true };
  });
}

export interface UsageRecord {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costMicroUsd: bigint;
  stopReason: string;
  latencyMs: number;
}

/** One row per model call (both attempts of a max_tokens retry count). */
export async function recordUsage(db: Db, member: MemberContext, records: readonly UsageRecord[]): Promise<void> {
  if (records.length === 0) {
    return;
  }
  await withUserTx(db, member, async (tx) => {
    await tx.aiUsage.createMany({
      data: records.map((record) => ({ orgId: member.orgId, userId: member.userId, feature: AI_FEATURE, ...record })),
    });
  });
}
