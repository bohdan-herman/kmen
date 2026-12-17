import type { Page } from "@playwright/test";

import { devVar, expect, test } from "./fixtures";

/** The deep-check header (architecture §9.1). */
const HEALTH_TOKEN_HEADER = "x-health-token";

interface ScriptTag {
  src: string | null;
  nonce: string | null;
}

/**
 * The `<script>` elements of a server-rendered HTML document, parsed by the
 * browser's own HTML parser (DOMParser documents are inert: nothing runs, and
 * nonce attributes stay readable). Never match HTML with regular expressions.
 */
async function scriptTags(page: Page, html: string): Promise<ScriptTag[]> {
  return page.evaluate((source) => {
    const document = new DOMParser().parseFromString(source, "text/html");
    return Array.from(document.querySelectorAll("script"), (script) => ({
      src: script.getAttribute("src"),
      nonce: script.getAttribute("nonce"),
    }));
  }, html);
}

const STATIC_HEADERS = {
  "strict-transport-security": /^max-age=\d{8,}; includeSubDomains$/,
  "x-content-type-options": /^nosniff$/,
  "x-frame-options": /^DENY$/,
  "referrer-policy": /^strict-origin-when-cross-origin$/,
  "permissions-policy": /camera=\(\).*geolocation=\(\).*microphone=\(\)/,
  "cross-origin-opener-policy": /^same-origin$/,
  "cross-origin-resource-policy": /^same-origin$/,
};

test.describe("health", () => {
  test("reports liveness only to the public", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, version: expect.any(String) });
  });

  test("reports the database up through Hyperdrive and the RLS path with the deploy token", async ({ request }) => {
    const response = await request.get("/api/health", { headers: { [HEALTH_TOKEN_HEADER]: devVar("HEALTH_CHECK_TOKEN") } });
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ ok: true, db: "up", version: expect.any(String) });
  });

  test("rejects a wrong token without a database check", async ({ request }) => {
    const response = await request.get("/api/health", { headers: { [HEALTH_TOKEN_HEADER]: "not-the-token" } });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
  });
});

test.describe("security headers", () => {
  for (const path of ["/", "/sign-in", "/sign-up", "/api/health", "/this/does/not/exist"]) {
    test(`are set on ${path}`, async ({ request }) => {
      const headers = (await request.get(path)).headers();
      for (const [name, pattern] of Object.entries(STATIC_HEADERS)) {
        expect(headers[name], name).toMatch(pattern);
      }
      const csp = headers["content-security-policy"] ?? "";
      expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).not.toContain("unsafe-inline");
      expect(csp).not.toContain("unsafe-eval");
      expect(csp).toContain(["/sign-up", "/sign-in"].includes(path) ? "frame-src https://challenges.cloudflare.com" : "frame-src 'none'");
    });
  }

  test("every script carries the nonce of its response's CSP, and nonces change per request", async ({ page, request }) => {
    const nonces: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const response = await request.get("/");
      const nonce = /'nonce-([^']+)'/.exec(response.headers()["content-security-policy"] ?? "")?.[1];
      expect(nonce).toBeDefined();
      const scripts = await scriptTags(page, await response.text());
      expect(scripts.length).toBeGreaterThan(0);
      expect(scripts.filter((script) => script.nonce !== nonce)).toEqual([]);
      nonces.push(nonce ?? "");
    }
    expect(nonces[0]).not.toBe(nonces[1]);
  });
});

test.describe("static assets", () => {
  test("are immutable, never sniffed and HTTPS-only (SEC-17)", async ({ page, request }) => {
    const scripts = await scriptTags(page, await (await request.get("/")).text());
    const script = scripts.find((tag) => tag.src?.startsWith("/_next/static/") === true)?.src;
    expect(script).toBeDefined();
    const headers = (await request.get(script ?? "")).headers();
    expect(headers["cache-control"]).toBe("public,max-age=31536000,immutable");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
  });
});

test.describe("proxy", () => {
  test("sends a visitor without a session from /app to sign-in, keeping the target", async ({ request }) => {
    const response = await request.get("/app/0191f6c2-0000-7000-8000-000000000000/inbox?group=lip", { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    const location = new URL(response.headers().location ?? "", "http://localhost");
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/app/0191f6c2-0000-7000-8000-000000000000/inbox?group=lip");
  });
});
