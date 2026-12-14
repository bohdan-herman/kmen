import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/*
 * Search terms (client names, policy numbers) travel in query strings, and
 * Workers invocation logs record every request URL. Only the allowlisted
 * structured logger may write to Workers Logs (SEC-07, T-PRIV-01).
 */

interface Observability {
  enabled?: boolean;
  logs?: { enabled?: boolean; invocation_logs?: boolean };
}

interface WranglerConfig extends Record<string, unknown> {
  observability?: Observability;
  env?: Record<string, { observability?: Observability }>;
}

/** wrangler.jsonc without its comments (none of its strings contain "//"). */
function readConfig(): WranglerConfig {
  const source = readFileSync(join(process.cwd(), "wrangler.jsonc"), "utf8");
  const json = source.replace(/^\s*\/\/.*$/gm, "").replace(/\s+\/\/[^"\n]*$/gm, "").replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(json) as WranglerConfig;
}

describe("wrangler.jsonc observability", () => {
  const config = readConfig();
  const environments = { top: config.observability, ...Object.fromEntries(Object.entries(config.env ?? {}).map(([name, env]) => [name, env.observability])) };

  it.each(Object.entries(environments))("%s: keeps Workers Logs but no invocation logs (no request URLs)", (_name, observability) => {
    expect(observability?.enabled).toBe(true);
    expect(observability?.logs?.invocation_logs).toBe(false);
  });
});
