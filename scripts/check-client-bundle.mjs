#!/usr/bin/env node
/**
 * Fails if server-only code or secret names reach the browser bundles
 * (threats T-AI-06, T-SC-02). Run after `next build`.
 *
 * `import "server-only"` already breaks the build when a server module is
 * imported from a Client Component; this check also catches what slips past
 * it: configuration names, SQL of the RLS path, the database client, and
 * connection strings inlined through `process.env`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const CLIENT_DIR = path.resolve(".next/static");

const FORBIDDEN = [
  // Secret and configuration names (docs/02-architecture.md §13.1).
  "BETTER_AUTH_SECRET",
  "TURNSTILE_SECRET_KEY",
  "DEMO_ACCOUNT_PASSWORD",
  "ANTHROPIC_API_KEY",
  "AI_GATEWAY_TOKEN",
  "DATABASE_URL_OWNER",
  "DATABASE_URL_APP",
  "CLOUDFLARE_API_TOKEN",
  "NEON_API_KEY",
  "HYPERDRIVE",
  // The database client and the RLS path.
  "PrismaClient",
  "query_compiler",
  "SET LOCAL ROLE",
  "set_config('app.",
  "kmen_app",
  "kmen_user",
  "postgres://",
  "postgresql://",
];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.name.endsWith(".js")) {
      yield full;
    }
  }
}

const findings = [];
let scanned = 0;
for (const file of walk(CLIENT_DIR)) {
  scanned += 1;
  const source = readFileSync(file, "utf8");
  for (const needle of FORBIDDEN) {
    if (source.includes(needle)) {
      findings.push(`${path.relative(process.cwd(), file)}: contains "${needle}"`);
    }
  }
}

if (scanned === 0) {
  console.error(`No client bundles found in ${CLIENT_DIR}; run the build first.`);
  process.exit(1);
}
if (findings.length > 0) {
  console.error(`Server-only code or secret names in client bundles:\n${findings.join("\n")}`);
  process.exit(1);
}
console.log(`Client bundles clean: ${scanned} files scanned for ${FORBIDDEN.length} markers.`);
