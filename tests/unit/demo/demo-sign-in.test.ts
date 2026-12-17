import { afterEach, describe, expect, it, vi } from "vitest";

import { type DemoSignInDependencies, handleDemoSignIn } from "@/features/demo/server/sign-in";

import { allowAll, denyAll } from "../../support/bindings";

const APP_URL = "https://kmen.example.dev";
const PASSWORD = "demo-password-for-tests";
const TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
const SECRET = "1x0000000000000000000000000000000AA";

/** Siteverify as Cloudflare answers it; records what it was asked. */
function siteverify(success: boolean) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ success, "error-codes": success ? [] : ["invalid-input-response"] })));
}

afterEach(() => {
  vi.restoreAllMocks();
});

function post(input: Record<string, string>, origin: string | null = APP_URL, token: string | null = TOKEN): Request {
  const fields = token === null ? input : { ...input, turnstileToken: token };
  const headers = new Headers({ "cf-connecting-ip": "198.18.0.9", "user-agent": "test" });
  if (origin !== null) {
    headers.set("origin", origin);
  }
  return new Request(`${APP_URL}/api/demo/sign-in`, { method: "POST", headers, body: new URLSearchParams(fields) });
}

function deps(answer: Response, overrides: Partial<DemoSignInDependencies> = {}) {
  const handler = vi.fn<(request: Request) => Promise<Response>>(() => Promise.resolve(answer));
  const verify = siteverify(true);
  const all: DemoSignInDependencies = { auth: { handler }, rateLimit: allowAll, appUrl: APP_URL, password: PASSWORD, turnstile: { secretKey: SECRET, fetch: verify }, ...overrides };
  return { handler, verify, deps: all };
}

function signedIn(): Response {
  const response = Response.json({ ok: true });
  response.headers.append("Set-Cookie", "__Secure-better-auth.session_token=abc; Path=/; HttpOnly; Secure; SameSite=Lax");
  return response;
}

describe("POST /api/demo/sign-in", () => {
  it("signs in as the chosen demo account with the server-side password and opens the app", async () => {
    const { handler, deps: d } = deps(signedIn());
    const response = await handleDemoSignIn(post({ account: "advisor" }), d);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/app");
    expect(response.headers.getSetCookie()).toEqual([expect.stringContaining("session_token=abc")]);
    const [request] = handler.mock.calls[0] ?? [];
    expect(request?.url).toBe(`${APP_URL}/api/auth/sign-in/email`);
    expect(request?.headers.get("origin")).toBe(APP_URL);
    expect(request?.headers.get("cf-connecting-ip")).toBe("198.18.0.9");
    expect(await request?.json()).toEqual({ email: "tomas@example.com", password: PASSWORD, rememberMe: true });
  });

  it("refuses a cross-site or origin-less post before anything else (T-IN-03)", async () => {
    for (const origin of ["https://evil.test", null]) {
      const { handler, deps: d } = deps(signedIn());
      expect((await handleDemoSignIn(post({ account: "manager" }, origin), d)).status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it("does not exist while no demo password is configured", async () => {
    const { handler, deps: d } = deps(signedIn(), { password: undefined });
    expect((await handleDemoSignIn(post({ account: "manager" }), d)).status).toBe(404);
    expect(handler).not.toHaveBeenCalled();
  });

  it("accepts only the two demo accounts", async () => {
    const { handler, deps: d } = deps(signedIn());
    for (const account of ["owner", "petra@example.com", ""]) {
      expect((await handleDemoSignIn(post({ account }), d)).status).toBe(422);
    }
    expect((await handleDemoSignIn(post({}), d)).status).toBe(422);
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns to the sign-in page when the per-IP limit is spent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { handler, deps: d } = deps(signedIn(), { rateLimit: denyAll });
    const response = await handleDemoSignIn(post({ account: "manager" }), d);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/sign-in?demo=rate_limited");
    expect(handler).not.toHaveBeenCalled();
  });

  it("explains that the demo is resetting when the accounts do not accept the password yet", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { deps: d } = deps(Response.json({ code: "INVALID_EMAIL_OR_PASSWORD" }, { status: 401 }));
    const response = await handleDemoSignIn(post({ account: "manager" }), d);
    expect(response.headers.get("location")).toBe("/sign-in?demo=unavailable");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(PASSWORD);
  });

  it("needs a passing Turnstile check before it signs anyone in (SEC-01)", async () => {
    const { handler, verify, deps: d } = deps(signedIn());
    const passed = await handleDemoSignIn(post({ account: "manager" }), d);
    expect(passed.headers.get("location")).toBe("/app");
    const [url, init] = verify.mock.calls[0] ?? [];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({ secret: SECRET, response: TOKEN, remoteip: "198.18.0.9" });

    handler.mockClear();
    for (const token of [null, "", "x".repeat(2049)]) {
      const refused = await handleDemoSignIn(post({ account: "manager" }, APP_URL, token), d);
      expect(refused.status).toBe(303);
      expect(refused.headers.get("location")).toBe("/sign-in?demo=turnstile");
    }
    const failing = deps(signedIn(), { turnstile: { secretKey: SECRET, fetch: siteverify(false) } });
    expect((await handleDemoSignIn(post({ account: "advisor" }), failing.deps)).headers.get("location")).toBe("/sign-in?demo=turnstile");
    const offline = deps(signedIn(), { turnstile: { secretKey: SECRET, fetch: vi.fn<typeof fetch>(() => Promise.reject(new Error("offline"))) } });
    expect((await handleDemoSignIn(post({ account: "advisor" }), offline.deps)).headers.get("location")).toBe("/sign-in?demo=turnstile");
    expect(handler).not.toHaveBeenCalled();
    expect(failing.handler).not.toHaveBeenCalled();
    expect(offline.handler).not.toHaveBeenCalled();
  });
});
