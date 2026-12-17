"use server";

import { revalidatePath } from "next/cache";

import { getMembership, type MemberContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { fail, ok, type Result } from "@/server/errors";
import { sendJob } from "@/server/jobs/producer";
import { errorFields, log } from "@/server/log";

import {
  assignExceptions,
  type BulkOutcome,
  confirmSuggestedMatches,
  createRuleFromGroup,
  matchLineManually,
  type PolicyOptionDto,
  reopenExceptions,
  resolveExceptions,
  searchPolicies,
  snoozeExceptions,
  type VersionedId,
} from "./decisions";
import { type ExceptionDetailDto, getExceptionDetail } from "./exception-detail";
import { getGroupPage, type InboxRowDto } from "./inbox";

/**
 * The inbox's server actions. Each is a public endpoint: it resolves the
 * caller's membership of the organisation named in the input, the data
 * layer re-parses the input and checks the role, and RLS checks again.
 */

async function caller(input: unknown): Promise<MemberContext | null> {
  const orgId = typeof input === "object" && input !== null && "orgId" in input ? input.orgId : null;
  return typeof orgId === "string" ? getMembership(orgId) : null;
}

function refreshed<T>(member: MemberContext, result: Result<T>): Result<T> {
  if (result.ok) {
    revalidatePath(`/app/${member.orgId}/exceptions`);
  }
  return result;
}

export async function resolveExceptionsAction(input: unknown): Promise<Result<BulkOutcome>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : refreshed(member, await resolveExceptions(getDb(), member, input));
}

export async function reopenExceptionsAction(input: unknown): Promise<Result<BulkOutcome>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : refreshed(member, await reopenExceptions(getDb(), member, input));
}

export async function assignExceptionsAction(input: unknown): Promise<Result<VersionedId[]>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : refreshed(member, await assignExceptions(getDb(), member, input));
}

export async function snoozeExceptionsAction(input: unknown): Promise<Result<VersionedId[]>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : refreshed(member, await snoozeExceptions(getDb(), member, input));
}

export async function confirmSuggestedMatchesAction(input: unknown): Promise<Result<VersionedId[]>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : refreshed(member, await confirmSuggestedMatches(getDb(), member, input));
}

export async function matchLineManuallyAction(input: unknown): Promise<Result<VersionedId>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : refreshed(member, await matchLineManually(getDb(), member, input));
}

/** Creates the group's rule and sends the re-match after the commit; the queue refusing leaves the job for the sweep. */
export async function createRuleFromGroupAction(input: unknown): Promise<Result<{ rulesVersion: number; lineCount: number }>> {
  const member = await caller(input);
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const result = await createRuleFromGroup(getDb(), member, input);
  if (!result.ok) {
    return result;
  }
  try {
    await sendJob(getServerEnv().JOBS, result.value.message);
  } catch (error) {
    log.error("job.send_failed", { orgId: member.orgId, ...errorFields(error) });
  }
  revalidatePath(`/app/${member.orgId}/exceptions`);
  return ok({ rulesVersion: result.value.rulesVersion, lineCount: result.value.lineCount });
}

export async function exceptionDetailAction(input: unknown): Promise<Result<ExceptionDetailDto>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : getExceptionDetail(getDb(), member, input);
}

export async function searchPoliciesAction(input: unknown): Promise<Result<PolicyOptionDto[]>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : searchPolicies(getDb(), member, input);
}

/** "Show all N": the next page of a group under the same filters. */
export async function groupPageAction(input: unknown): Promise<Result<{ rows: InboxRowDto[]; nextAfter: string | null }>> {
  const member = await caller(input);
  return member === null ? fail("NOT_FOUND") : getGroupPage(getDb(), member, input);
}
