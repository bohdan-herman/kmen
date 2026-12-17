import "server-only";

import { z } from "zod";

import { AUTH_BASE_PATH } from "@/server/auth/better-auth";
import type { AccountLimit } from "@/server/auth/account-limit";
import { handleAuthRequest } from "@/server/auth/handler";
import { log } from "@/server/log";
import { hasTrustedOrigin } from "@/server/security/origin";
import { verifyTurnstile } from "@/server/security/turnstile";
import { DEMO_ACCOUNT_KINDS, DEMO_ACCOUNTS } from "@/shared/demo-accounts";

import type { DemoSignInProblem } from "../schemas";

/**
 * `POST /api/demo/sign-in` (US-03): the sign-in page's demo buttons are a
 * plain form, so they work before any JavaScript loads. The handler signs in
 * through Better Auth's own endpoint — behind the same origin check and
 * per-IP limit as the sign-in form (`handleAuthRequest`) — with the password
 * from the Worker secret, which therefore never reaches the browser. Anyone
 * can enter the shared demo, so each entry also needs a passing Turnstile
 * check (SEC-01): a script cannot open demo sessions in a loop. On
 * success it forwards the session cookie and opens the app; otherwise it
 * returns to the sign-in page with a reason the panel explains.
 */

export interface DemoSignInDependencies {
  auth: { handler: (request: Request) => Promise<Response> };
  rateLimit: RateLimit;
  appUrl: string;
  /** `DEMO_ACCOUNT_PASSWORD`; unset = the demo is off. */
  password: string | undefined;
  /** `TURNSTILE_SECRET_KEY` and the siteverify call (injectable for tests). */
  turnstile: { secretKey: string; fetch?: typeof fetch };
}

const demoSignInForm = z.object({ account: z.enum(DEMO_ACCOUNT_KINDS) });

function seeOther(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}

function backToSignIn(problem: DemoSignInProblem): Response {
  return seeOther(`/sign-in?demo=${problem}`);
}

/** The headers Better Auth reads for the origin check, its rate limiter and the session record. */
function forwardedHeaders(request: Request, appUrl: string): Headers {
  const headers = new Headers({ "Content-Type": "application/json", Origin: new URL(appUrl).origin });
  for (const name of ["cf-connecting-ip", "user-agent"]) {
    const value = request.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return headers;
}

const everyAccountAllowed: AccountLimit = () => Promise.resolve({ allowed: true });

export async function handleDemoSignIn(request: Request, deps: DemoSignInDependencies): Promise<Response> {
  if (!hasTrustedOrigin(request, deps.appUrl)) {
    return Response.json({ code: "FORBIDDEN" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (deps.password === undefined) {
    return Response.json({ code: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ code: "VALIDATION" }, { status: 422, headers: { "Cache-Control": "no-store" } });
  }
  const parsed = demoSignInForm.safeParse({ account: form.get("account") });
  if (!parsed.success) {
    return Response.json({ code: "VALIDATION" }, { status: 422, headers: { "Cache-Control": "no-store" } });
  }
  if (!(await verifyTurnstile(form.get("turnstileToken"), deps.turnstile.secretKey, request.headers.get("cf-connecting-ip"), deps.turnstile.fetch))) {
    return backToSignIn("turnstile");
  }
  const { email } = DEMO_ACCOUNTS[parsed.data.account];
  const signIn = new Request(new URL(`${AUTH_BASE_PATH}/sign-in/email`, deps.appUrl), {
    method: "POST",
    headers: forwardedHeaders(request, deps.appUrl),
    body: JSON.stringify({ email, password: deps.password, rememberMe: true }),
  });
  // Every visitor shares the demo accounts, so a per-account limit would lock
  // the demo for everyone; Turnstile and the per-IP limit guard this route.
  const response = await handleAuthRequest(signIn, { auth: deps.auth, rateLimit: deps.rateLimit, accountLimit: everyAccountAllowed, appUrl: deps.appUrl });
  if (response.status === 429) {
    return backToSignIn("rate_limited");
  }
  if (!response.ok) {
    // 401: the nightly reset has not created the accounts with this password yet.
    log.warn("demo.sign_in_failed", { status: response.status });
    return backToSignIn("unavailable");
  }
  const opened = seeOther("/app");
  for (const cookie of response.headers.getSetCookie()) {
    opened.headers.append("Set-Cookie", cookie);
  }
  return opened;
}
