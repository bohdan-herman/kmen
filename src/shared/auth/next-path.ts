/**
 * Where to go after signing in. Only same-site paths are accepted, so a link
 * such as `/sign-in?next=https://evil.example` or `?next=//evil.example`
 * cannot turn the sign-in page into an open redirect.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/app"): string {
  if (next === null || next === undefined || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) {
    return fallback;
  }
  return next;
}

/**
 * The invitation page. Its token lives in the URL fragment and the tab's
 * session storage, so `next` never carries it (ADR 0017 pattern).
 */
export const INVITATION_PATH = "/invite";
