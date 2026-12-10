/**
 * Structured JSON logger (architecture §12).
 *
 * Only allowlisted fields are written, so names, amounts, cell contents,
 * tokens and cookies cannot reach Workers Logs by accident — not even through
 * an `as` cast. Errors are reduced to their class name and a short code.
 *
 * No `server-only` import: the Worker entry (worker.ts) uses this module and
 * is bundled by Wrangler outside Next.js. The module holds no secrets.
 */

import { sqlStateOf } from "./db/errors";

const ALLOWED_FIELDS = [
  "requestId",
  "route",
  "method",
  "status",
  "durationMs",
  "dbMs",
  "userId",
  "orgId",
  "jobId",
  "jobType",
  "cron",
  "count",
  "code",
  "sqlState",
  "errorName",
  "digest",
  "routeType",
  // AI usage (ADR 0012): model id, token counts, cost and stop reason — never prompt or answer text.
  "model",
  "inputTokens",
  "outputTokens",
  "costMicroUsd",
  "stopReason",
] as const;

type AllowedField = (typeof ALLOWED_FIELDS)[number];
type LogValue = string | number | boolean | null;
export type LogFields = Partial<Record<AllowedField, LogValue>>;
export type LogLevel = "info" | "warn" | "error";

const CODE_PATTERN = /^[A-Za-z0-9_.-]{1,40}$/;

function write(level: LogLevel, event: string, fields: LogFields): void {
  const entry: Record<string, LogValue> = { ts: new Date().toISOString(), level, event };
  for (const key of ALLOWED_FIELDS) {
    const value = fields[key];
    if (value !== undefined) {
      entry[key] = value;
    }
  }
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const log = {
  info: (event: string, fields: LogFields = {}) => write("info", event, fields),
  warn: (event: string, fields: LogFields = {}) => write("warn", event, fields),
  error: (event: string, fields: LogFields = {}) => write("error", event, fields),
};

function readCode(value: unknown): string | undefined {
  if (typeof value === "object" && value !== null && "code" in value) {
    const { code } = value;
    if (typeof code === "string" && CODE_PATTERN.test(code)) {
      return code;
    }
  }
  return undefined;
}

/**
 * Safe fields for an unknown error: its class name, a short code (a Prisma
 * error code or a driver code) and the Postgres SQLSTATE when there is one.
 * Messages are dropped because database and validation messages can echo
 * user data.
 */
export function errorFields(error: unknown): Pick<LogFields, "errorName" | "code" | "sqlState"> {
  if (!(error instanceof Error)) {
    return { errorName: typeof error };
  }
  const fields: Pick<LogFields, "errorName" | "code" | "sqlState"> = { errorName: error.name };
  const code = readCode(error) ?? readCode(error.cause);
  if (code !== undefined) {
    fields.code = code;
  }
  const sqlState = sqlStateOf(error);
  if (sqlState !== undefined) {
    fields.sqlState = sqlState;
  }
  return fields;
}
