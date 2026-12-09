#!/usr/bin/env node
/**
 * Fails unless SheetJS resolves to Community Edition 0.20.3 from the official
 * CDN with an integrity hash (ADR 0008, T-IN-11). The npm registry's `xlsx`
 * is stuck at 0.18.5, affected by CVE-2023-30533 and CVE-2024-22363; a
 * lockfile regenerated against the registry would silently bring it back.
 */
import { readFileSync } from "node:fs";

const EXPECTED_VERSION = "0.20.3";
const EXPECTED_URL = `https://cdn.sheetjs.com/xlsx-${EXPECTED_VERSION}/xlsx-${EXPECTED_VERSION}.tgz`;

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const problems = [];

for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (path !== "node_modules/xlsx" && !path.endsWith("/node_modules/xlsx")) {
    continue;
  }
  if (entry.version !== EXPECTED_VERSION) {
    problems.push(`${path}: version ${entry.version}, expected ${EXPECTED_VERSION}`);
  }
  if (entry.resolved !== EXPECTED_URL) {
    problems.push(`${path}: resolved from ${entry.resolved}, expected ${EXPECTED_URL}`);
  }
  if (typeof entry.integrity !== "string" || !entry.integrity.startsWith("sha512-")) {
    problems.push(`${path}: no sha512 integrity hash`);
  }
}

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
if (manifest.dependencies?.xlsx !== EXPECTED_URL) {
  problems.push(`package.json: xlsx must be "${EXPECTED_URL}"`);
}
if (!("node_modules/xlsx" in (lock.packages ?? {}))) {
  problems.push("package-lock.json: xlsx is missing");
}

if (problems.length > 0) {
  console.error(`SheetJS check failed:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`SheetJS ${EXPECTED_VERSION} from cdn.sheetjs.com, integrity pinned.`);
