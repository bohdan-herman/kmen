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
