import { describe, expect, it, vi } from "vitest";

import { handleHealthRequest, HEALTH_TOKEN_HEADER, type HealthDependencies } from "@/server/health/handler";

/** Obviously fake: a repeated pattern, not a secret (gitleaks reads a literal 64-hex string as an API key). */
const TOKEN = "0123456789abcdef".repeat(4);

function deps(overrides: Partial<HealthDependencies> = {}) {
  const checkDatabase = vi.fn<HealthDependencies["checkDatabase"]>().mockResolvedValue("up");
  return { checkDatabase, deps: { version: "abc1234", expectedToken: () => TOKEN, checkDatabase, ...overrides } };
}

function request(token?: string): Request {
  const headers = new Headers();
  if (token !== undefined) {
    headers.set(HEALTH_TOKEN_HEADER, token);
  }
  return new Request("https://kmen.example.dev/api/health", { headers });
}

describe("GET /api/health", () => {
  it("reports liveness without touching the database when no token is sent", async () => {
    const { checkDatabase, deps: d } = deps();
    const response = await handleHealthRequest(request(), d);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, version: "abc1234" });
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it("checks the database with the configured token", async () => {
    const { checkDatabase, deps: d } = deps();
    const response = await handleHealthRequest(request(TOKEN), d);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, db: "up", version: "abc1234" });
    expect(checkDatabase).toHaveBeenCalledOnce();
  });

  it("answers 503 when the deep check finds the database down", async () => {
    const { deps: d } = deps({ checkDatabase: () => Promise.resolve("down") });
    const response = await handleHealthRequest(request(TOKEN), d);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, db: "down", version: "abc1234" });
  });

  it.each([
    ["a wrong token", TOKEN.replace(/f$/, "e")],
    ["a prefix of the token", TOKEN.slice(0, 32)],
    ["an empty token", ""],
  ])("rejects %s with 401 and no database work", async (_label, token) => {
    const { checkDatabase, deps: d } = deps();
    const response = await handleHealthRequest(request(token), d);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it("rejects every token where deep checks are not configured", async () => {
    const { checkDatabase, deps: d } = deps({ expectedToken: () => undefined });
    expect((await handleHealthRequest(request(TOKEN), d)).status).toBe(401);
    expect(checkDatabase).not.toHaveBeenCalled();
  });
});
