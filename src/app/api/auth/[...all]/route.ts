import { getAuth } from "@/server/auth/context";
import { handleAuthRequest } from "@/server/auth/handler";
import { getServerEnv } from "@/server/env";

/** Better Auth (ADR 0006), behind the origin check and the per-IP limit. */
async function handle(request: Request): Promise<Response> {
  const env = getServerEnv();
  return handleAuthRequest(request, { auth: getAuth(), rateLimit: env.RL_AUTH, appUrl: env.APP_URL });
}

export const GET = handle;
export const POST = handle;
