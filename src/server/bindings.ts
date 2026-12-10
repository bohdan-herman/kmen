import { z } from "zod";

/**
 * zod checks for Worker bindings, shared by the request configuration
 * (env.ts) and the queue and cron handlers (jobs/env.ts). Bindings are
 * objects with methods; checking the methods we call catches a missing or
 * misnamed binding before the first request uses it.
 *
 * No `server-only` import: worker.ts bundles this module outside Next.js.
 */

function hasMethods(value: unknown, names: readonly string[]): boolean {
  return typeof value === "object" && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === "function");
}

export const appEnvSchema = z.enum(["local", "preview", "production"]);

export const hyperdriveBinding = z.object({
  connectionString: z.string().regex(/^postgres(ql)?:\/\//, "expected a postgres:// URL"),
});

export const rateLimitBinding = z.custom<RateLimit>((value) => hasMethods(value, ["limit"]), "expected a Rate Limiting binding");

export const r2Binding = z.custom<R2Bucket>((value) => hasMethods(value, ["put", "get", "head", "delete", "list"]), "expected an R2 bucket binding");

export const queueBinding = z.custom<Queue>((value) => hasMethods(value, ["send", "sendBatch"]), "expected a Queue producer binding");

/** The shared demo's password (US-03): published on the sign-in page's buttons, but kept out of git. */
export const demoPasswordSchema = z.string().min(12).max(128);
