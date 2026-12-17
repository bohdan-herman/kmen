import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { config, proxy } from "@/proxy";

function nonceOf(csp: string | null): string | undefined {
  return /'nonce-([^']+)'/.exec(csp ?? "")?.[1];
}

describe("proxy", () => {
  it("passes public pages through with a nonce for Next.js and security headers", () => {
    const response = proxy(new NextRequest("https://kmen.example.dev/"));
    const csp = response.headers.get("Content-Security-Policy");
    const nonce = nonceOf(csp);

    expect(response.status).toBe(200);
    expect(nonce).toBeDefined();
    // NextResponse.next() forwards overridden request headers as x-middleware-request-*.
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    expect(csp).toContain("upgrade-insecure-requests");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("allows the Turnstile frame only on the pages that render the widget", () => {
    const frameSrc = (path: string) =>
      /frame-src ([^;]+)/.exec(proxy(new NextRequest(`https://kmen.example.dev${path}`)).headers.get("Content-Security-Policy") ?? "")?.[1];
    // Sign-up, the shared-demo buttons on sign-in, and the overview's first-run shared-demo button.
    for (const path of ["/sign-up", "/sign-in", "/app/0191f6c2-0000-7000-8000-000000000000"]) {
      expect(frameSrc(path), path).toBe("https://challenges.cloudflare.com");
    }
    for (const path of ["/", "/invite", "/reset-password", "/app/x", "/app/0191f6c2-0000-7000-8000-000000000000/inbox", "/sign-in/x", "/api/health"]) {
      expect(frameSrc(path), path).toBe("'none'");
    }
  });

  it("uses a fresh nonce for every request", () => {
    const first = nonceOf(proxy(new NextRequest("https://kmen.example.dev/")).headers.get("Content-Security-Policy"));
    const second = nonceOf(proxy(new NextRequest("https://kmen.example.dev/")).headers.get("Content-Security-Policy"));
    expect(first).not.toBe(second);
  });

  it("does not upgrade requests on plain-HTTP local servers", () => {
    const csp = proxy(new NextRequest("http://localhost:3000/")).headers.get("Content-Security-Policy");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it.each(["/app", "/app/0191f6c2-0000-7000-8000-000000000000/inbox"])(
    "sends visitors without a session cookie from %s to sign-in, keeping the target",
    (pathname) => {
      const response = proxy(new NextRequest(`https://kmen.example.dev${pathname}?group=lip`));
      expect(response.status).toBe(307);
      const location = new URL(response.headers.get("location") ?? "");
      expect(location.pathname).toBe("/sign-in");
      expect(location.searchParams.get("next")).toBe(`${pathname}?group=lip`);
      expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    },
  );

  it.each(["__Secure-better-auth.session_token", "better-auth.session_token"])(
    "lets a request with the %s cookie reach the page, which authorises it",
    (cookie) => {
      const request = new NextRequest("https://kmen.example.dev/app/x", { headers: { cookie: `${cookie}=t` } });
      expect(proxy(request).status).toBe(200);
    },
  );

  it.each(["/application", "/apps/x", "/"])("treats %s as public", (pathname) => {
    expect(proxy(new NextRequest(`https://kmen.example.dev${pathname}`)).status).toBe(200);
  });

  it("skips build assets and prefetches", () => {
    const [matcher] = config.matcher;
    const pattern = new RegExp(`^${matcher?.source ?? ""}$`);
    expect(pattern.test("/_next/static/chunks/app.js")).toBe(false);
    expect(pattern.test("/favicon.ico")).toBe(false);
    expect(pattern.test("/api/health")).toBe(true);
    expect(matcher?.missing.map((rule) => rule.key)).toEqual(["next-router-prefetch", "purpose"]);
  });
});
