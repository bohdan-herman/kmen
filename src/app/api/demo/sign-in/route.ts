import { handleDemoSignIn } from "@/features/demo/server/sign-in";
import { getAuth } from "@/server/auth/context";
import { getServerEnv } from "@/server/env";

/** The sign-in page's demo buttons (US-03): Better Auth's sign-in with the demo password. */
export async function POST(request: Request): Promise<Response> {
  const env = getServerEnv();
  return handleDemoSignIn(request, {
    auth: getAuth(),
    rateLimit: env.RL_AUTH,
    appUrl: env.APP_URL,
    password: env.DEMO_ACCOUNT_PASSWORD,
    turnstile: { secretKey: env.TURNSTILE_SECRET_KEY },
  });
}
