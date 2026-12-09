"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { fail, type Result } from "@/server/errors";

import { actOnDeadline } from "./deadlines";

/** Done / reopen / snooze / assign / note on a deadline: membership here, rules in the data layer and RLS. */
export async function deadlineAction(orgId: unknown, input: unknown): Promise<Result<{ version: number }>> {
  const member = typeof orgId === "string" ? await getMembership(orgId) : null;
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const result = await actOnDeadline(getDb(), member, input);
  if (result.ok) {
    revalidatePath(`/app/${member.orgId}/deadlines`);
  }
  return result;
}
