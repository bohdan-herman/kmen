"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { fail, type Result } from "@/server/errors";

import { createInsurer, updateInsurer } from "./insurers";

/* Insurer settings (managers): membership loaded here, the role checked by the data layer and RLS. */

async function member(orgId: unknown) {
  return typeof orgId === "string" ? getMembership(orgId) : null;
}

export async function createInsurerAction(orgId: unknown, input: unknown): Promise<Result<{ id: string }>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await createInsurer(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}`, "layout");
  }
  return result;
}

export async function updateInsurerAction(orgId: unknown, input: unknown): Promise<Result<null>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await updateInsurer(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}`, "layout");
  }
  return result;
}
