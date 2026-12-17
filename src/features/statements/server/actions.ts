"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { fail, type Result } from "@/server/errors";
import { log } from "@/server/log";

import { discardStatementInput } from "../schemas";
import { discardStatement } from "./files";
import { purgeDiscardedNow } from "./purge";

/**
 * Discards a statement file from the library popover. Authorised here and
 * again by RLS. The original leaves R2 right after the commit (SEC-26); if
 * that fails, the daily purge removes it.
 */
export async function discardStatementAction(input: unknown): Promise<Result<null>> {
  const orgId = typeof input === "object" && input !== null && "orgId" in input ? input.orgId : null;
  const member = typeof orgId === "string" ? await getMembership(orgId) : null;
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const db = getDb();
  const result = await discardStatement(db, member, input);
  if (result.ok) {
    const { fileId } = discardStatementInput.parse(input);
    await purgeDiscardedNow(db, getServerEnv().STATEMENTS, member, fileId).catch(() => {
      log.warn("statement.purge_deferred", { route: "discardStatementAction", requestId: member.requestId });
    });
    revalidatePath(`/app/${member.orgId}/statements`);
  }
  return result;
}
