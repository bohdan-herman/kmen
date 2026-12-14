import "server-only";

import { SUGGEST_MAX_BYTES, suggestMappingRequestSchema } from "@/features/ai/schemas";
import type { MappingModel } from "@/server/ai/model";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { errorResponse, jsonResponse, rateLimitedResponse, readJson } from "@/server/http/responses";
import { hasTrustedOrigin } from "@/server/security/origin";
import { allowAttempt } from "@/server/security/rate-limit";
import { fieldErrorsOf } from "@/shared/field-errors";

import { suggestMapping } from "./suggest";

/** What the suggestion route needs; injected so tests drive it with a fake model. */
export interface SuggestRouteDeps {
  db: Db;
  appUrl: string;
  enabled: boolean;
  /** RL_AI: 10 requests per 60 s per organisation and per user (SEC-06). */
  limit: RateLimit;
  monthlyBudgetUsd: number;
  model(): MappingModel;
  userId(): Promise<string | null>;
  member(orgId: string): Promise<MemberContext | null>;
}

export const AI_RETRY_AFTER_SECONDS = 60;

/**
 * `POST /api/ai/suggest-mapping` (ADR 0012, T-AI-01…05): Origin, session,
 * manager of the organisation (others get 404), the feature flag, the
 * per-org rate limit, then the ≤ 16 KB masked payload. The answer is a
 * suggestion only; nothing is stored except usage.
 */
export async function handleSuggestMapping(request: Request, deps: SuggestRouteDeps): Promise<Response> {
  if (!hasTrustedOrigin(request, deps.appUrl)) {
    return errorResponse("FORBIDDEN");
  }
  if ((await deps.userId()) === null) {
    return errorResponse("UNAUTHENTICATED");
  }
  const body = await readJson(request, SUGGEST_MAX_BYTES);
  if (!body.ok) {
    return errorResponse(body.code);
  }
  const orgId = typeof body.value === "object" && body.value !== null && "orgId" in body.value ? body.value.orgId : null;
  const member = typeof orgId === "string" ? await deps.member(orgId) : null;
  if (member === null || member.role === "advisor" || !deps.enabled) {
    return errorResponse("NOT_FOUND");
  }
  if (!(await allowAttempt(deps.limit, `ai:${member.orgId}`)) || !(await allowAttempt(deps.limit, `ai-user:${member.userId}`))) {
    return rateLimitedResponse(AI_RETRY_AFTER_SECONDS);
  }
  const parsed = suggestMappingRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    return errorResponse("VALIDATION", fieldErrorsOf(parsed.error));
  }
  return jsonResponse(await suggestMapping({ db: deps.db, model: deps.model(), monthlyBudgetUsd: deps.monthlyBudgetUsd }, member, parsed.data));
}
