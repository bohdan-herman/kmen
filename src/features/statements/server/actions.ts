"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { fail, type Result } from "@/server/errors";

import { discardStatement } from "./files";

/** Discards a statement file from the library popover. Authorised here and again by RLS. */
export async function discardStatementAction(input: unknown): Promise<Result<null>> {
  const orgId = typeof input === "object" && input !== null && "orgId" in input ? input.orgId : null;
  const member = typeof orgId === "string" ? await getMembership(orgId) : null;
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const result = await discardStatement(getDb(), member, input);
  if (result.ok) {
    revalidatePath(`/app/${member.orgId}/statements`);
  }
  return result;
}
