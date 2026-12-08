import { afterEach, describe, expect, it, vi } from "vitest";

import { logRequestError } from "@/server/request-error";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logRequestError", () => {
  it("logs the digest the user sees, the route pattern and safe error fields — never the path or the message", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = Object.assign(new Error("relation for Petra Dvořáková failed"), { digest: "2796506659", code: "P2028" });
    logRequestError(failure, "GET", { routePath: "/app/[orgId]/settings/members", routeType: "render" });
    const line = String(error.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({
      level: "error",
      event: "request.error",
      route: "/app/[orgId]/settings/members",
      routeType: "render",
      method: "GET",
      digest: "2796506659",
      errorName: "Error",
      code: "P2028",
    });
    expect(line).not.toContain("Petra");
  });

  it("copes with errors without a digest", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logRequestError("boom", "POST", { routePath: "/invite/[token]", routeType: "action" });
    expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toMatchObject({ digest: null, errorName: "string" });
  });
});
