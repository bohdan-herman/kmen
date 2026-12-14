import { describe, expect, it } from "vitest";

import { expectedDbError, fail, HTTP_STATUS, ok } from "@/server/errors";

function driverError(originalCode: string, originalMessage: string): Error {
  return Object.assign(new Error("Invalid invocation"), {
    code: "P2010",
    meta: { driverAdapterError: { cause: { originalCode, originalMessage } } },
  });
}

describe("typed results", () => {
  it("builds success and failure values", () => {
    expect(ok(3)).toEqual({ ok: true, value: 3 });
    expect(fail("VALIDATION", { name: ["too short"] })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { name: ["too short"] } });
    expect(fail("NOT_FOUND")).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("answers foreign objects with 404, never 403", () => {
    expect(HTTP_STATUS.NOT_FOUND).toBe(404);
    expect(HTTP_STATUS.RATE_LIMITED).toBe(429);
  });

  it("gives the upload failures their HTTP meaning", () => {
    expect([HTTP_STATUS.PERIOD_CLOSED, HTTP_STATUS.PAYLOAD_TOO_LARGE, HTTP_STATUS.UNSUPPORTED_FILE, HTTP_STATUS.HASH_MISMATCH, HTTP_STATUS.CHUNK_MISMATCH]).toEqual([409, 413, 415, 422, 409]);
  });
});

describe("expectedDbError", () => {
  it.each([
    ["23514", "an organisation needs at least one owner", "LAST_OWNER"],
    ["22023", "invitation invalid or expired", "INVITATION_INVALID"],
    ["53400", "sandbox capacity reached", "SANDBOX_CAP"],
    ["53400", "sandbox per user", "SANDBOX_EXISTS"],
    ["54000", "quota exceeded: lines", "QUOTA_EXCEEDED"],
    ["54000", "quota exceeded: organisation limit", "QUOTA_EXCEEDED"],
    ["53000", "project size limit exceeded", "UNAVAILABLE"],
    ["23505", "duplicate key value", "CONFLICT"],
    ["22023", "password reset link invalid", "RESET_LINK_INVALID"],
    ["22023", "password reset: target not found", "NOT_FOUND"],
    ["42501", "password reset: target belongs to another organisation", "RESET_NOT_ALLOWED"],
    ["42501", "password reset: demo", "DEMO_LOCKED"],
    ["42501", "password reset: issuer is not an owner", "FORBIDDEN"],
    ["55000", "period is closed", "PERIOD_CLOSED"],
  ] as const)("maps SQLSTATE %s (%s) to %s", (state, message, code) => {
    expect(expectedDbError(driverError(state, message))).toBe(code);
  });

  it.each([
    ["a check constraint other than the owner guard", driverError("23514", 'violates check constraint "x"')],
    ["permission denied (a bug, not a user error)", driverError("42501", "permission denied for table x")],
    ["a plain error", new Error("boom")],
  ])("leaves %s unexpected", (_label, error) => {
    expect(expectedDbError(error)).toBeUndefined();
  });
});
