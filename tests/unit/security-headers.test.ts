import { describe, expect, it } from "vitest";

import {
  applySecurityHeaders,
  buildContentSecurityPolicy,
  createNonce,
  STATIC_SECURITY_HEADERS,
} from "@/server/security/headers";

function directives(csp: string): Map<string, string> {
  return new Map(
    csp.split(";").map((part) => {
      const [name = "", ...values] = part.trim().split(/\s+/);
      return [name, values.join(" ")];
    }),
  );
}

describe("createNonce", () => {
  it("returns 128 random bits as base64, different every time", () => {
    const nonces = new Set(Array.from({ length: 100 }, createNonce));
    expect(nonces.size).toBe(100);
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    }
  });
});

describe("buildContentSecurityPolicy", () => {
  const production = directives(buildContentSecurityPolicy({ nonce: "abc", isDev: false, upgradeInsecureRequests: true, allowTurnstile: false }));

  it("allows scripts only by nonce, with no inline or eval escape hatch", () => {
    expect(production.get("script-src")).toBe("'self' 'nonce-abc' 'strict-dynamic'");
    expect(production.get("style-src")).toBe("'self' 'nonce-abc'");
  });

  it("forbids framing, plugins, base-tag hijacking and foreign form targets", () => {
    expect(production.get("frame-ancestors")).toBe("'none'");
    expect(production.get("object-src")).toBe("'none'");
    expect(production.get("base-uri")).toBe("'none'");
    expect(production.get("form-action")).toBe("'self'");
    expect(production.get("default-src")).toBe("'self'");
    expect(production.get("worker-src")).toBe("'self'");
    expect(production.has("upgrade-insecure-requests")).toBe(true);
    expect(production.get("frame-src")).toBe("'none'");
  });

  it("lets only the Turnstile page frame Cloudflare's challenge, and nothing else", () => {
    const signUp = directives(
      buildContentSecurityPolicy({ nonce: "abc", isDev: false, upgradeInsecureRequests: true, allowTurnstile: true }),
    );
    expect(signUp.get("frame-src")).toBe("https://challenges.cloudflare.com");
    expect(signUp.get("script-src")).toBe("'self' 'nonce-abc' 'strict-dynamic'");
  });

  it("relaxes only what next dev needs", () => {
    const dev = directives(buildContentSecurityPolicy({ nonce: "abc", isDev: true, upgradeInsecureRequests: false, allowTurnstile: false }));
    expect(dev.get("script-src")).toBe("'self' 'nonce-abc' 'strict-dynamic' 'unsafe-eval'");
    expect(dev.get("style-src")).toBe("'self' 'unsafe-inline'");
    expect(dev.has("upgrade-insecure-requests")).toBe(false);
  });
});

describe("applySecurityHeaders", () => {
  it("sets the CSP and every static header", () => {
    const headers = new Headers({ "X-Frame-Options": "SAMEORIGIN" });
    applySecurityHeaders(headers, "default-src 'self'");
    expect(headers.get("Content-Security-Policy")).toBe("default-src 'self'");
    for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) {
      expect(headers.get(name)).toBe(value);
    }
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Strict-Transport-Security")).toMatch(/max-age=\d{8,}/);
  });
});
