import { z } from "@/shared/zod";

/** A single-use link token: 32 random bytes, base64url (src/server/security/tokens.ts). */
export const oneTimeTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
