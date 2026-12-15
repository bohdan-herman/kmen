"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getRequestContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { allowAttempt, clientIp } from "@/server/security/rate-limit";

import { createSandbox } from "./sandbox";

export interface SandboxFormState {
  error: "SANDBOX_CAP" | "SANDBOX_EXISTS" | "SANDBOX_DAILY" | "RATE_LIMITED" | "DEMO_LOCKED" | "FAILED" | null;
}

/**
 * "Načíst ukázkovou kancelář" (US-04, 04-screens §2): a new sandbox
 * organisation for the signed-in user, then its overview, which shows the
 * seed's progress. A public endpoint like every action: the session is
 * checked here, the cap in the database; each user and each IP may start a
 * few per minute (`RL_AUTH`, T-AUTH-02).
 */
export async function createSandboxAction(): Promise<SandboxFormState> {
  const user = await getRequestContext();
  if (user === null) {
    redirect("/sign-in?next=/app");
  }
  const env = getServerEnv();
  const [byUser, byIp] = await Promise.all([
    allowAttempt(env.RL_AUTH, `sandbox:${user.userId}`),
    allowAttempt(env.RL_AUTH, `sandbox-ip:${clientIp(await headers())}`),
  ]);
  if (!byUser || !byIp) {
    return { error: "RATE_LIMITED" };
  }
  const result = await createSandbox(getDb(), user, env.JOBS);
  if (!result.ok) {
    const known = result.code === "SANDBOX_CAP" || result.code === "SANDBOX_EXISTS" || result.code === "SANDBOX_DAILY" || result.code === "DEMO_LOCKED" ? result.code : "FAILED";
    return { error: known };
  }
  redirect(`/app/${result.value.orgId}`);
}
