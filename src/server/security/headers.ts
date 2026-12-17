/**
 * Security headers for every document and API response (threat T-OUT-03,
 * T-AUTH-03). The CSP uses a per-request nonce, so every page renders
 * dynamically (ADR 0015).
 *
 * No `server-only` import: `proxy.ts` uses this module and Next.js compiles
 * the proxy without the `react-server` condition. The module holds no secrets.
 */

export interface CspOptions {
  nonce: string;
  /** `next dev` needs `eval` for React's debugging stack traces and injects unnonced styles. */
  isDev: boolean;
  /** Only over HTTPS: on plain-HTTP local servers the upgrade would break every request. */
  upgradeInsecureRequests: boolean;
  /** Pages with the Turnstile widget may frame Cloudflare's challenge (ADR 0015); nothing else frames anything. */
  allowTurnstile: boolean;
}

/** Turnstile's challenge iframe origin. Its script is loaded by our nonced code, so 'strict-dynamic' covers it. */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/**
 * The pages that render the Turnstile widget, and so may frame its challenge:
 * sign-up, the shared-demo buttons on sign-in, and an organisation's overview,
 * whose first-run state offers the shared demo too.
 */
const TURNSTILE_PAGES = [/^\/sign-up$/, /^\/sign-in$/, /^\/app\/[0-9a-f-]{36}$/];

export function rendersTurnstile(pathname: string): boolean {
  return TURNSTILE_PAGES.some((page) => page.test(pathname));
}

/** 128 bits from the platform CSPRNG, base64-encoded. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

export function buildContentSecurityPolicy({ nonce, isDev, upgradeInsecureRequests, allowTurnstile }: CspOptions): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    allowTurnstile ? `frame-src ${TURNSTILE_ORIGIN}` : "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (upgradeInsecureRequests) {
    directives.push("upgrade-insecure-requests");
  }
  return directives.join("; ");
}

/** Headers that do not depend on the request. */
export const STATIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "accelerometer=(), browsing-topics=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export function applySecurityHeaders(headers: Headers, contentSecurityPolicy: string): void {
  headers.set("Content-Security-Policy", contentSecurityPolicy);
  for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) {
    headers.set(name, value);
  }
}
