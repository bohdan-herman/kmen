import { describe, expect, it } from "vitest";

import { hasTrustedOrigin } from "@/server/security/origin";

const APP_URL = "https://kmen.example.dev";

function request(method: string, origin?: string): Request {
  const headers = new Headers();
  if (origin !== undefined) {
    headers.set("origin", origin);
  }
  return new Request(`${APP_URL}/api/things`, { method, headers });
}

describe("hasTrustedOrigin", () => {
  it.each(["GET", "HEAD", "OPTIONS"])("lets safe method %s through without an Origin", (method) => {
    expect(hasTrustedOrigin(request(method), APP_URL)).toBe(true);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("accepts %s from the app's own origin", (method) => {
    expect(hasTrustedOrigin(request(method, APP_URL), APP_URL)).toBe(true);
  });

  it.each([
    ["a missing Origin", undefined],
    ["the opaque null origin", "null"],
    ["another site", "https://evil.example"],
    ["a look-alike subdomain", "https://kmen.example.dev.evil.example"],
    ["the same host over http", "http://kmen.example.dev"],
    ["another port", "https://kmen.example.dev:8443"],
  ])("rejects a mutation with %s", (_label, origin) => {
    expect(hasTrustedOrigin(request("POST", origin), APP_URL)).toBe(false);
  });

  it("compares against the origin of APP_URL, ignoring its path", () => {
    expect(hasTrustedOrigin(request("POST", APP_URL), `${APP_URL}/some/path`)).toBe(true);
  });
});
