/**
 * The few Better Auth endpoints the auth pages call, with plain `fetch`:
 * Better Auth's own client would cost more JavaScript than these pages may
 * load (architecture §11.1).
 */

export type AuthOutcome =
  | { kind: "ok" }
  | { kind: "error"; status: number; code: string | null; retryAfterSeconds: number | null }
  | { kind: "network" };

function retryAfter(headers: Headers): number | null {
  const value = Number(headers.get("retry-after") ?? headers.get("x-retry-after"));
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "code" in body && typeof body.code === "string") {
      return body.code;
    }
  } catch {
    // Not JSON (e.g. a gateway error page): the status says enough.
  }
  return null;
}

export async function postAuth(path: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<AuthOutcome> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    return { kind: "network" };
  }
  if (response.ok) {
    return { kind: "ok" };
  }
  return { kind: "error", status: response.status, code: await errorCode(response), retryAfterSeconds: retryAfter(response.headers) };
}
