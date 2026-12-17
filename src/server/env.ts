import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { z } from "zod";

import { appEnvSchema, demoPasswordSchema, hyperdriveBinding, queueBinding, r2Binding, rateLimitBinding } from "./bindings";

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
    HYPERDRIVE: hyperdriveBinding,
    /** Enables the deep /api/health check; set per deploy by the deploy workflow. */
    HEALTH_CHECK_TOKEN: z.string().min(32).optional(),
    /** Signs session cookies (ADR 0006). */
    BETTER_AUTH_SECRET: z.string().min(32),
    /** Public Turnstile site key for the sign-up widget; the secret verifies its tokens. */
    TURNSTILE_SITE_KEY: z.string().min(1),
    TURNSTILE_SECRET_KEY: z.string().min(1),
    /** Workers Rate Limiting binding: per-IP limit on the auth endpoints (T-AUTH-01). */
    RL_AUTH: rateLimitBinding,
    /** Per-user limit on the import endpoints: 60 requests per 10 s (T-IN-02). */
    RL_INGEST: rateLimitBinding,
    /** Private R2 bucket of original statement files, EU jurisdiction (ADR 0007). */
    STATEMENTS: r2Binding,
    /** Producer of the background job queue (ADR 0011). */
    JOBS: queueBinding,
    /** The demo accounts' password (US-03); unset = no demo panel on the sign-in page. */
    DEMO_ACCOUNT_PASSWORD: demoPasswordSchema.optional(),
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
