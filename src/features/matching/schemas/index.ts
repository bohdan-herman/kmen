import { z } from "@/shared/zod";

import { NORMALIZATION_OPS } from "@/shared/policy-key";

/**
 * Contracts of the matching feature: job payloads (read back from
 * `job_runs`), the rule settings actions, and the explanation JSON the
 * matching statements write to `statement_lines.match_reason` and
 * `exceptions.detail` (ADR 0009 "explainable").
 */

export const matchImportPayloadSchema = z.strictObject({ importId: z.uuid() });
export type MatchImportPayload = z.infer<typeof matchImportPayloadSchema>;

export const rematchInsurerPayloadSchema = z.strictObject({ insurerId: z.uuid(), rulesVersion: z.int().min(1) });
export type RematchInsurerPayload = z.infer<typeof rematchInsurerPayloadSchema>;

/** Idempotency keys (ADR 0009): one matching run per import and rules version; one re-match per rules version. */
export function matchJobKey(importId: string, rulesVersion: number): string {
  return `match:${importId}:${rulesVersion}`;
}

export function rematchJobKey(insurerId: string, rulesVersion: number): string {
  return `rematch:${insurerId}:${rulesVersion}`;
}

/** Steps of a matching run as the UI counts them ("Párování · krok 6 z 8"). */
export const MATCH_STEPS = 8;

export const ruleSchema = z.strictObject({ op: z.enum(NORMALIZATION_OPS), arg: z.string().min(1).max(16).nullable() });

export const moveRuleInput = z.strictObject({
  orgId: z.uuid(),
  ruleId: z.uuid(),
  direction: z.enum(["up", "down"]),
});
export type MoveRuleInput = z.infer<typeof moveRuleInput>;

export const setRuleActiveInput = z.strictObject({
  orgId: z.uuid(),
  ruleId: z.uuid(),
  active: z.boolean(),
});
export type SetRuleActiveInput = z.infer<typeof setRuleActiveInput>;

// ── explanations ───────────────────────────────────────────────────────────

const money = z.number().int();

export const expectedReasonSchema = z.object({
  agreementId: z.uuid().nullable().optional(),
  basis: z.enum(["acquisition", "first_year", "renewal"]),
  rateBp: z.number().int(),
  baseMinor: money,
  policyYear: z.number().int(),
  expectedMinor: money,
});

export const clawbackReasonSchema = z.object({
  verdict: z.enum(["ok", "policy_active", "no_agreement", "nothing_due", "amount"]),
  method: z.enum(["none", "full_within", "linear", "zdpz_50_pro_rata"]).nullable(),
  windowMonths: z.number().int().nullable(),
  monthsInForce: z.number().int().nullable(),
  capMonths: z.number().int().nullable(),
  legalRuleCode: z.string().nullable(),
  endDate: z.string().nullable(),
  endReason: z.string().nullable(),
  expectedMinor: money.nullable(),
});

const baseReason = {
  raw: z.string(),
  key: z.string(),
  rulesVersion: z.number().int(),
};

/** `statement_lines.match_reason`: written by SQL, read leniently by the UI. */
export const matchReasonSchema = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("key"),
    ...baseReason,
    rules: z.array(ruleSchema),
    expected: expectedReasonSchema.optional(),
    clawback: clawbackReasonSchema.optional(),
  }),
  z.object({
    step: z.literal("duplicate"),
    ...baseReason,
    duplicateOfLineId: z.uuid(),
    duplicateOfImportId: z.uuid(),
    duplicateOfPeriod: z.string(),
  }),
  z.object({
    step: z.literal("rule_suggestion"),
    ...baseReason,
    suggestedRules: z.array(ruleSchema),
    candidatePolicyId: z.uuid(),
  }),
  z.object({
    step: z.literal("suggestion"),
    ...baseReason,
    candidatePolicyId: z.uuid(),
    nameScore: z.number(),
    runnerUpScore: z.number().nullable(),
    premiumBaseMinor: money.nullable(),
    instalmentMinor: money,
  }),
  z.object({ step: z.literal("unknown"), ...baseReason }),
]);

export type MatchReason = z.infer<typeof matchReasonSchema>;
export type ExpectedReason = z.infer<typeof expectedReasonSchema>;
export type ClawbackReason = z.infer<typeof clawbackReasonSchema>;
/** `exceptions.detail` of a missing payment (matching step 7). */
export const missingDetailSchema = z.object({
  basis: z.enum(["first_year", "renewal"]),
  rateBp: z.int(),
  baseMinor: z.coerce.number(),
  policyYear: z.int(),
  frequency: z.string(),
  expectedMinor: z.coerce.number(),
});
export type MissingDetail = z.infer<typeof missingDetailSchema>;

export * from "./inbox";
