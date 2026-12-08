import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { z } from "zod";

const appEnvSchema = z.enum(["local", "preview", "production"]);

/**
 * Runtime configuration of the Worker: bindings and vars from wrangler.jsonc,
 * secrets from `wrangler secret` (deployed) or `.dev.vars` (local).
 * Only what the code reads is listed; a missing or malformed value fails the
 * request instead of running with a wrong configuration.
 */
export const serverEnvSchema = z
  .object({
    APP_ENV: appEnvSchema,
    APP_URL: z.url({ protocol: /^https?$/, hostname: z.regexes.hostname }),
    HYPERDRIVE: z.object({
      connectionString: z.string().regex(/^postgres(ql)?:\/\//, "expected a postgres:// URL"),
    }),
    /** Enables the deep /api/health check; set per deploy by the deploy workflow. */
    HEALTH_CHECK_TOKEN: z.string().min(32).optional(),
    /** Signs session cookies (ADR 0006). */
    BETTER_AUTH_SECRET: z.string().min(32),
    /** Public Turnstile site key for the sign-up widget; the secret verifies its tokens. */
    TURNSTILE_SITE_KEY: z.string().min(1),
    TURNSTILE_SECRET_KEY: z.string().min(1),
    /** Workers Rate Limiting binding: per-IP limit on the auth endpoints (T-AUTH-01). */
    RL_AUTH: z.custom<RateLimit>(
      (value) => typeof value === "object" && value !== null && "limit" in value && typeof value.limit === "function",
      "expected a Rate Limiting binding",
    ),
  })
  .refine((env) => env.APP_ENV === "local" || env.APP_URL.startsWith("https://"), {
    message: "APP_URL must use https outside local development",
    path: ["APP_URL"],
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/**
 * Validates raw Worker bindings. The error lists only the names of the
 * offending settings, never their values (they may be secrets).
 */
export function parseServerEnv(raw: unknown): ServerEnv {
  const result = serverEnvSchema.safeParse(raw);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Invalid server configuration: ${names.join(", ")}`);
  }
  return result.data;
}

export function getServerEnv(): ServerEnv {
  return parseServerEnv(getCloudflareContext().env);
}
