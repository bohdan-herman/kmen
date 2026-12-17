import "server-only";

import { type ModelSuggestion, modelSuggestionSchema, type SuggestMappingRequest, type SuggestMappingResponse, MODEL_SUGGESTION_JSON_SCHEMA } from "@/features/ai/schemas";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { log } from "@/server/log";
import { type MappingModel, ModelError, type ModelReply } from "@/server/ai/model";
import { costMicroUsd } from "@/server/ai/pricing";
import { SYSTEM_PROMPT, userMessage } from "@/server/ai/prompt";

import { checkBudget, recordUsage, type UsageRecord } from "./budget";

export interface SuggestDeps {
  db: Db;
  model: MappingModel;
  monthlyBudgetUsd: number;
  now?: () => number;
}

/**
 * Suggests a column mapping (US-13, ADR 0012): budget first, one call, one
 * retry when the answer was cut off at `max_tokens`, then the answer is
 * parsed and checked against the sample (indexes that exist, each field
 * once). A refusal or an unusable answer means "map by hand"; nothing is
 * applied here — the mapper pre-fills its form and the user saves.
 */
export async function suggestMapping(deps: SuggestDeps, member: MemberContext, request: SuggestMappingRequest): Promise<SuggestMappingResponse> {
  const budget = await checkBudget(deps.db, member, deps.monthlyBudgetUsd);
  if (!budget.ok) {
    return { status: "budget", scope: budget.scope };
  }
  const now = deps.now ?? Date.now;
  const records: UsageRecord[] = [];
  const call = async (): Promise<ModelReply> => {
    const started = now();
    const reply = await deps.model.complete({ system: SYSTEM_PROMPT, user: userMessage(request), schema: MODEL_SUGGESTION_JSON_SCHEMA });
    const record = {
      model: deps.model.name,
      inputTokens: reply.usage.inputTokens,
      outputTokens: reply.usage.outputTokens,
      cacheReadTokens: reply.usage.cacheReadTokens,
      costMicroUsd: costMicroUsd(deps.model.name, reply.usage),
      stopReason: reply.stopReason,
      latencyMs: Math.max(0, Math.round(now() - started)),
    };
    records.push(record);
    log.info("ai.suggestion", {
      orgId: member.orgId,
      model: record.model,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      costMicroUsd: Number(record.costMicroUsd),
      stopReason: record.stopReason,
      durationMs: record.latencyMs,
    });
    return reply;
  };

  let result: SuggestMappingResponse;
  try {
    let reply = await call();
    if (reply.stopReason === "max_tokens") {
      reply = await call();
    }
    result = interpret(reply, request.headers.length);
  } catch (error) {
    if (!(error instanceof ModelError)) {
      throw error;
    }
    log.warn("ai.suggestion_failed", { orgId: member.orgId, code: error.kind });
    result = { status: "failed" };
  } finally {
    await recordUsage(deps.db, member, records);
  }
  return result;
}

/** Branches on `stop_reason` before reading content (refusal: no server-side fallback for this model). */
export function interpret(reply: ModelReply, columnCount: number): SuggestMappingResponse {
  if (reply.stopReason !== "end_turn" || reply.text === null) {
    return { status: "unavailable" };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(reply.text);
  } catch {
    return { status: "unavailable" };
  }
  const parsed = modelSuggestionSchema.safeParse(raw);
  if (!parsed.success) {
    return { status: "unavailable" };
  }
  const suggestion = keepValidColumns(parsed.data, columnCount);
  return suggestion.columns.length === 0 ? { status: "unavailable" } : { status: "suggested", suggestion };
}

/** Drops columns past the sample and repeated indexes or fields (first answer wins). */
function keepValidColumns(suggestion: ModelSuggestion, columnCount: number): ModelSuggestion {
  const indexes = new Set<number>();
  const fields = new Set<string>();
  const columns = suggestion.columns.filter((column) => {
    if (column.index >= columnCount || indexes.has(column.index) || fields.has(column.field)) {
      return false;
    }
    indexes.add(column.index);
    fields.add(column.field);
    return true;
  });
  return { ...suggestion, columns };
}
