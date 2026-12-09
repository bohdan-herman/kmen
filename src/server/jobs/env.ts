import { z } from "zod";

import { appEnvSchema, hyperdriveBinding, queueBinding, r2Binding } from "../bindings";

/**
 * What the queue and cron handlers read from the Worker's bindings: the
 * database (through Hyperdrive, as `kmen_app` like every request), the job
 * queue and the statement bucket. No secrets: jobs never sign sessions or
 * call third parties.
 */
export const jobEnvSchema = z.object({
  APP_ENV: appEnvSchema,
  HYPERDRIVE: hyperdriveBinding,
  JOBS: queueBinding,
  STATEMENTS: r2Binding,
});

export type JobEnv = z.infer<typeof jobEnvSchema>;

/** Validates raw bindings; the error names the offending bindings only. */
export function parseJobEnv(raw: unknown): JobEnv {
  const result = jobEnvSchema.safeParse(raw);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Invalid job configuration: ${names.join(", ")}`);
  }
  return result.data;
}
