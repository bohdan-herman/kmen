"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { fail, type Result } from "@/server/errors";
import { sendJob } from "@/server/jobs/producer";
import { errorFields, log } from "@/server/log";

import { moveRule, type RuleChange, setRuleActive } from "./rules";

/**
 * Rule settings actions (public endpoints: each authorises itself, and RLS
 * again). The re-match job is sent after the change committed; if the queue
 * refuses, the job stays queued for the stale-job sweep and the change still
 * stands.
 */
async function member(input: unknown) {
  const orgId = typeof input === "object" && input !== null && "orgId" in input ? input.orgId : null;
  return typeof orgId === "string" ? getMembership(orgId) : null;
}

async function afterChange(orgId: string, result: Result<RuleChange>): Promise<Result<{ rulesVersion: number }>> {
  if (!result.ok) {
    return result;
  }
  try {
    await sendJob(getServerEnv().JOBS, result.value.message);
  } catch (error) {
    log.error("job.send_failed", { orgId, ...errorFields(error) });
  }
  revalidatePath(`/app/${orgId}/settings/rules`);
  return { ok: true, value: { rulesVersion: result.value.rulesVersion } };
}

export async function moveRuleAction(input: unknown): Promise<Result<{ rulesVersion: number }>> {
  const caller = await member(input);
  if (caller === null) {
    return fail("NOT_FOUND");
  }
  return afterChange(caller.orgId, await moveRule(getDb(), caller, input));
}

export async function setRuleActiveAction(input: unknown): Promise<Result<{ rulesVersion: number }>> {
  const caller = await member(input);
  if (caller === null) {
    return fail("NOT_FOUND");
  }
  return afterChange(caller.orgId, await setRuleActive(getDb(), caller, input));
}
