import { dbErrorOf } from "./db/errors";

/**
 * Expected failures, as typed results (architecture §9). The UI maps each code
 * to designed copy; clients never see messages, SQL or stack traces (T-OUT-01).
 */
export const ERROR_CODES = [
  "VALIDATION",
  "UNAUTHENTICATED",
  "NOT_FOUND",
  "FORBIDDEN",
  "CONFLICT",
  "RATE_LIMITED",
  "LAST_OWNER",
  "INVITATION_INVALID",
  "RESET_NOT_ALLOWED",
  "RESET_LINK_INVALID",
  "DEMO_LOCKED",
  "SANDBOX_CAP",
  // The user already has a live sandbox (one per user, SEC-02)
  "SANDBOX_EXISTS",
  // The user has created three sandboxes today (SEC-27)
  "SANDBOX_DAILY",
  // A per-organisation or per-user quota (SEC-01): files, bytes, lines, organisations
  "QUOTA_EXCEEDED",
  "UNAVAILABLE",
  "INTERNAL",
  // Statement import (M2, ADR 0007, ADR 0008)
  "PERIOD_CLOSED",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_FILE",
  "HASH_MISMATCH",
  "CHUNK_MISMATCH",
  // Book and deadlines (M5, M7): an edit based on an older version of the row
  "VERSION_CONFLICT",
  // AI mapping suggestion (M8, ADR 0012): the daily or monthly budget is used up
  "AI_BUDGET",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type FieldErrors = Partial<Record<string, string[]>>;

export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; fieldErrors?: FieldErrors };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail(code: ErrorCode, fieldErrors?: FieldErrors): { ok: false; code: ErrorCode; fieldErrors?: FieldErrors } {
  return fieldErrors === undefined ? { ok: false, code } : { ok: false, code, fieldErrors };
}

/** HTTP status for route handlers. Foreign objects are 404, never 403 (architecture §6.1). */
export const HTTP_STATUS: Readonly<Record<ErrorCode, number>> = {
  VALIDATION: 422,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  LAST_OWNER: 409,
  INVITATION_INVALID: 410,
  RESET_NOT_ALLOWED: 403,
  RESET_LINK_INVALID: 410,
  DEMO_LOCKED: 403,
  SANDBOX_CAP: 503,
  SANDBOX_EXISTS: 409,
  SANDBOX_DAILY: 429,
  QUOTA_EXCEEDED: 403,
  UNAVAILABLE: 503,
  INTERNAL: 500,
  PERIOD_CLOSED: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_FILE: 415,
  HASH_MISMATCH: 422,
  CHUNK_MISMATCH: 409,
  VERSION_CONFLICT: 409,
  AI_BUDGET: 429,
};

const PASSWORD_RESET_REFUSALS: readonly (readonly [string, ErrorCode])[] = [
  ["password reset: target belongs to another organisation", "RESET_NOT_ALLOWED"],
  ["password reset: demo", "DEMO_LOCKED"],
  ["password reset: issuer is not an owner", "FORBIDDEN"],
];

/**
 * The expected database failures and what they mean for the user. Anything
 * else is unexpected and stays an exception (logged, shown as a 500 page).
 */
export function expectedDbError(error: unknown): ErrorCode | undefined {
  const info = dbErrorOf(error);
  if (info === undefined) {
    return undefined;
  }
  switch (info.sqlState) {
    case "23514":
      // Raised by the trigger that keeps every organisation an owner.
      return info.message.includes("at least one owner") ? "LAST_OWNER" : undefined;
    case "22023":
      // Raised by app.accept_invitation() for unknown, used and expired links,
      // and by the password-reset functions (ADR 0017).
      if (info.message.includes("invitation")) {
        return "INVITATION_INVALID";
      }
      if (info.message.includes("password reset: target not found")) {
        return "NOT_FOUND";
      }
      return info.message.includes("password reset") ? "RESET_LINK_INVALID" : undefined;
    case "42501":
      // Refusals of app.issue_password_reset(); any other 42501 (an RLS or
      // privilege violation) stays unexpected.
      return PASSWORD_RESET_REFUSALS.find(([text]) => info.message.includes(text))?.[1];
    case "55000":
      // The closed-period trigger (ADR 0010); append-only refusals stay unexpected.
      return info.message.includes("period is closed") ? "PERIOD_CLOSED" : undefined;
    case "53400":
      if (info.message.includes("sandbox per user")) {
        return "SANDBOX_EXISTS";
      }
      return info.message.includes("sandbox daily limit") ? "SANDBOX_DAILY" : "SANDBOX_CAP";
    case "54000":
      // The quota triggers and app.create_organization() (migration tenant_quotas).
      return info.message.includes("quota exceeded") ? "QUOTA_EXCEEDED" : undefined;
    case "53000":
      // Neon's monthly compute quota is used up (architecture §11.3).
      return "UNAVAILABLE";
    case "23505":
      return "CONFLICT";
    default:
      return undefined;
  }
}

/** Runs database work and turns an expected database refusal into its typed result. */
export async function guarded<T>(work: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await work();
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}
