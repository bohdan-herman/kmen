import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { z } from "zod";

import { appEnvSchema, rateLimitBinding } from "../bindings";

const gatewayUrl = z.url({ protocol: /^https$/, hostname: /^gateway\.ai\.cloudflare\.com$/ });

/**
 * Configuration of the mapping suggestion (ADR 0012), read only by the AI
 * route so a missing AI secret never breaks the rest of the app. With the
 * flag off nothing else is required. `AI_PROVIDER=fake` answers from a local
 * deterministic model (development and e2e, never production); with the real
 * provider the gateway URL, its token and the API key are required.
 */
const aiEnvSchema = z
  .object({
    APP_ENV: appEnvSchema,
    AI_MAPPING_ENABLED: z.enum(["true", "false"]).default("false"),
    AI_PROVIDER: z.enum(["anthropic", "fake"]).default("anthropic"),
    AI_MODEL: z.string().min(1).default("claude-haiku-5-5"),
    AI_MONTHLY_BUDGET_USD: z.coerce.number().positive().max(1_000).default(10),
    /** `https://gateway.ai.cloudflare.com/v1/{account}/{gateway}/anthropic` (wrangler.jsonc var; a placeholder until the gateway exists). */
    AI_GATEWAY_BASE_URL: z.string().optional(),
    /** Sent as `cf-aig-authorization: Bearer …` to the authenticated gateway. */
    AI_GATEWAY_TOKEN: z.string().min(1).optional(),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    /** 10 suggestions per 60 s per organisation (wrangler.jsonc). */
    RL_AI: rateLimitBinding,
  })
  .refine((env) => env.APP_ENV !== "production" || env.AI_PROVIDER === "anthropic", { path: ["AI_PROVIDER"] })
  .superRefine((env, ctx) => {
    // Claude is called only through the authenticated gateway (ADR 0012, T-AI-06); checked once the feature is on.
    if (env.AI_MAPPING_ENABLED === "false" || env.AI_PROVIDER === "fake") {
      return;
    }
    if (!gatewayUrl.safeParse(env.AI_GATEWAY_BASE_URL).success) {
      ctx.addIssue({ code: "custom", path: ["AI_GATEWAY_BASE_URL"], message: "invalid" });
    }
    for (const name of ["AI_GATEWAY_TOKEN", "ANTHROPIC_API_KEY"] as const) {
      if (env[name] === undefined) {
        ctx.addIssue({ code: "custom", path: [name], message: "required" });
      }
    }
  });

export type AiEnv = z.infer<typeof aiEnvSchema>;

/** Validates the AI settings; the error names the settings, never their values. */
export function parseAiEnv(raw: unknown): AiEnv {
  const result = aiEnvSchema.safeParse(raw);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Invalid AI configuration: ${names.join(", ")}`);
  }
  return result.data;
}

export function getAiEnv(): AiEnv {
  return parseAiEnv(getCloudflareContext().env);
}

/** Whether the mapper shows the button; a broken configuration hides it instead of failing the page. */
export function aiMappingEnabled(): boolean {
  try {
    return getAiEnv().AI_MAPPING_ENABLED === "true";
  } catch {
    return false;
  }
}
