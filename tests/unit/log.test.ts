import { afterEach, describe, expect, it, vi } from "vitest";

import { errorFields, type LogFields, log } from "@/server/log";

afterEach(() => {
  vi.restoreAllMocks();
});

function captured(spy: { mock: { calls: unknown[][] } }): Record<string, unknown> {
  return JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<string, unknown>;
}

describe("log", () => {
  it("writes one JSON line with the level, event and allowlisted fields", () => {
    const info = vi.spyOn(console, "log").mockImplementation(() => undefined);
    log.info("request.done", { route: "/api/health", status: 200, durationMs: 12 });
    expect(captured(info)).toMatchObject({ level: "info", event: "request.done", route: "/api/health", status: 200, durationMs: 12 });
    expect(typeof captured(info).ts).toBe("string");
  });

  it("drops fields that are not on the allowlist, even through a cast", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fields = { orgId: "org-1", email: "petra@example.com", amountMinor: 41200, token: "abc" } as LogFields;
    log.warn("something", fields);
    expect(captured(warn)).toEqual({ ts: expect.any(String), level: "warn", event: "something", orgId: "org-1" });
  });

  it("routes errors to console.error", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    log.error("job.failed", { jobId: "j-1" });
    expect(captured(error)).toMatchObject({ level: "error", jobId: "j-1" });
  });
});

describe("errorFields", () => {
  it("keeps the class name and drops the message", () => {
    expect(errorFields(new TypeError("Petra Dvořáková owes 412 Kč"))).toEqual({ errorName: "TypeError" });
  });

  it("extracts a short code and the SQLSTATE from a Prisma driver error", () => {
    const error = Object.assign(new Error("Raw query failed. Code: `42501`. Message: `permission denied for table x`"), {
      name: "PrismaClientKnownRequestError",
      code: "P2010",
    });
    expect(errorFields(error)).toEqual({ errorName: "PrismaClientKnownRequestError", code: "P2010", sqlState: "42501" });
  });

  it("takes the SQLSTATE from Prisma's driver-adapter details", () => {
    const error = Object.assign(new Error("Invalid `prisma.client.create()` invocation: Petra"), {
      name: "PrismaClientKnownRequestError",
      code: "P2004",
      meta: { driverAdapterError: { cause: { originalCode: "42501", originalMessage: "new row violates row-level security policy" } } },
    });
    expect(errorFields(error)).toEqual({ errorName: "PrismaClientKnownRequestError", code: "P2004", sqlState: "42501" });
  });

  it("reads a code from the cause and ignores codes that could carry data", () => {
    expect(errorFields(new Error("x", { cause: { code: "ECONNREFUSED" } }))).toEqual({ errorName: "Error", code: "ECONNREFUSED" });
    expect(errorFields(Object.assign(new Error("x"), { code: "value with spaces and data" }))).toEqual({ errorName: "Error" });
  });

  it("handles thrown non-errors", () => {
    expect(errorFields("oops")).toEqual({ errorName: "string" });
  });
});
