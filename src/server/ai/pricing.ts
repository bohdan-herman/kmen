import type { ModelUsage } from "./model";

/**
 * List prices in USD per million tokens (bundled `claude-api` skill, model
 * table cached 2026-11-03; prompts ≤ 100K tokens). Cache reads cost 0.1× and
 * 5-minute cache writes 1.25× the input price. A model without a row here
 * cannot be called: the budget would be meaningless.
 */
const PRICES_USD_PER_MTOK: Readonly<Record<string, { input: number; output: number }>> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

export function isPricedModel(model: string): boolean {
  return Object.hasOwn(PRICES_USD_PER_MTOK, model);
}

/**
 * Cost in micro-USD, rounded up. USD per million tokens equals micro-USD per
 * token, so the arithmetic stays in integers of thousandths.
 */
export function costMicroUsd(model: string, usage: ModelUsage): bigint {
  const price = PRICES_USD_PER_MTOK[model];
  if (price === undefined) {
    throw new Error("unpriced model");
  }
  const input = Math.round(price.input * 1_000);
  const output = Math.round(price.output * 1_000);
  const milli = usage.inputTokens * input + usage.outputTokens * output + Math.ceil((usage.cacheReadTokens * input) / 10) + Math.ceil((usage.cacheWriteTokens * input * 5) / 4);
  return BigInt(Math.ceil(milli / 1_000));
}
