const BASE = "https://app.invalid";
/** C0 controls and DEL: the URL parser drops tab and newline, so "/\t/evil.example" would become "//evil.example". */
const CONTROL = /[\u0000-\u001f\u007f]/;
/** The only places a sign-in continues to: the app and the invitation page. */
const ALLOWED = [/^\/app(\/|$)/, /^\/invite$/];

/**
 * Where to go after signing in. The value is resolved the way the browser
 * would resolve it and must stay on this origin and inside the app or the
 * invitation page, so `next=https://evil.example`, `//evil.example`,
 * `/\t/evil.example` (SEC-03) or `/app/../elsewhere` cannot turn the sign-in
 * page into an open redirect.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/app"): string {
  if (next === null || next === undefined || !next.startsWith("/") || next.includes("\\") || CONTROL.test(next)) {
    return fallback;
  }
  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE || !ALLOWED.some((pattern) => pattern.test(url.pathname))) {
    return fallback;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The invitation page. Its token lives in the URL fragment and the tab's
 * session storage, so `next` never carries it (ADR 0017 pattern).
 */
export const INVITATION_PATH = "/invite";
