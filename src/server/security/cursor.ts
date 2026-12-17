/**
 * Signed keyset cursors (architecture §8.1). A cursor is
 * `base64url(json).base64url(hmac)`: the JSON carries a SHA-256 of the scope
 * it was made for (screen, sort and filter) and the last row's sort value and
 * id. Only the digest travels, so a cursor stays short however many filter
 * values the scope holds (QA-02). The HMAC (SHA-256, key derived from BETTER_AUTH_SECRET with its own
 * label) stops a client from forging a cursor into another sort or filter;
 * the caller still validates the decoded values with zod.
 */

import type { z } from "zod";

const LABEL = "kmen:keyset-cursor:v1";

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) {
    return null;
  }
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function cursorKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = new Uint8Array(await crypto.subtle.sign("HMAC", base, encoder.encode(LABEL)));
  return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Cursors are short; anything longer is not one of ours. */
export const MAX_CURSOR_LENGTH = 600;

async function scopeDigest(scope: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(scope))));
}

export async function signCursor(secret: string, scope: string, payload: unknown): Promise<string> {
  const body = encoder.encode(JSON.stringify({ s: await scopeDigest(scope), p: payload }));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await cursorKey(secret), body));
  return `${toBase64Url(body)}.${toBase64Url(mac)}`;
}

/** The payload of a cursor signed for exactly `scope`, or null (forged, tampered, other scope, malformed). */
export async function verifyCursor(secret: string, scope: string, cursor: string): Promise<unknown> {
  if (cursor.length > MAX_CURSOR_LENGTH) {
    return null;
  }
  const [bodyText = "", macText = "", ...rest] = cursor.split(".");
  const body = fromBase64Url(bodyText);
  const mac = fromBase64Url(macText);
  if (rest.length > 0 || body === null || mac === null) {
    return null;
  }
  const valid = await crypto.subtle.verify("HMAC", await cursorKey(secret), mac, body);
  if (!valid) {
    return null;
  }
  try {
    const decoded: unknown = JSON.parse(new TextDecoder().decode(body));
    if (typeof decoded === "object" && decoded !== null && "s" in decoded && decoded.s === (await scopeDigest(scope)) && "p" in decoded) {
      return decoded.p;
    }
    return null;
  } catch {
    return null;
  }
}

/** Where a keyset page starts: after the cursor's row, at the top (`after: null`), or nowhere (a bad cursor). */
export type PageStart<T> = { ok: true; after: T | null } | { ok: false };

/**
 * Reads a page request's cursor: `""` asks for the first page; anything else
 * must be a cursor signed for exactly `scope` whose payload passes `schema`.
 *
 * The signature is checked on every request, the first page included (`""`
 * never verifies), so request input decides only how the result is read,
 * never whether the check runs. The first page grants nothing either: the
 * query stays scoped by the caller's context and RLS.
 */
export async function readPageCursor<T>(secret: string, scope: string, cursor: string, schema: z.ZodType<T>): Promise<PageStart<T>> {
  const verified = await verifyCursor(secret, scope, cursor);
  if (cursor === "") {
    return { ok: true, after: null };
  }
  const payload = schema.safeParse(verified);
  return payload.success ? { ok: true, after: payload.data } : { ok: false };
}
