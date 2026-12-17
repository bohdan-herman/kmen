/**
 * Lower-case hex SHA-256 of text (UTF-8) or bytes. WebCrypto only, so it
 * runs the same in the browser, the parser worker, Workers and Node.
 */
export async function sha256Hex(data: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
