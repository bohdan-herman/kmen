import { accountLimit } from "@/server/auth/account-limit";
import { getAuth } from "@/server/auth/context";
import { handleAuthRequest } from "@/server/auth/handler";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";

/** Better Auth (ADR 0006), behind the origin check and the per-IP and per-account limits. */
async function handle(request: Request): Promise<Response> {
  const env = getServerEnv();
  return handleAuthRequest(request, { auth: getAuth(), rateLimit: env.RL_AUTH, accountLimit: accountLimit(getDb()), appUrl: env.APP_URL });
}

export const GET = handle;
export const POST = handle;
