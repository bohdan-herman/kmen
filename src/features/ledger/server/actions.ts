"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { fail, type Result } from "@/server/errors";

import { type AdjustmentCreatedDto, createAdjustment } from "./adjustments";
import { type ClosedPeriodDto, closePeriod } from "./close";
import { addSplit, type SplitDto } from "./splits";

/**
 * Ledger actions (public endpoints): each resolves the caller's membership
 * of the organisation named in the input; the data layer checks the role
 * and RLS checks it again.
 */
async function caller(input: unknown) {
  const orgId = typeof input === "object" && input !== null && "orgId" in input ? input.orgId : null;
  return typeof orgId === "string" ? getMembership(orgId) : null;
}

export async function closePeriodAction(input: unknown): Promise<Result<ClosedPeriodDto>> {
  const member = await caller(input);
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const result = await closePeriod(getDb(), member, input);
  revalidatePath(`/app/${member.orgId}/periods`, "layout");
  return result;
}

export async function createAdjustmentAction(input: unknown): Promise<Result<AdjustmentCreatedDto>> {
  const member = await caller(input);
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const result = await createAdjustment(getDb(), member, input);
  if (result.ok) {
    revalidatePath(`/app/${member.orgId}/periods`, "layout");
  }
  return result;
}

export async function addSplitAction(input: unknown): Promise<Result<SplitDto>> {
  const member = await caller(input);
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const result = await addSplit(getDb(), member, input);
  if (result.ok) {
    revalidatePath(`/app/${member.orgId}/settings/splits`);
  }
  return result;
}
