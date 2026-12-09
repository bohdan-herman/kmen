/** 32 bytes from the platform CSPRNG, base64url without padding (43 characters). */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** Lower-case hex SHA-256; only this ever reaches the database for single-use tokens. */
export { sha256Hex } from "@/shared/sha256";
