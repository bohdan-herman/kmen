"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { fail, type Result } from "@/server/errors";
import { type ClientOptionDto, lookupClients } from "@/server/search/clients";

import { getPolicyDetail, type PolicyDetailDto } from "./detail";
import { bulkAssignAdvisor, createPolicy, editPolicyInline, updatePolicy, type WriteResult } from "./policies";
import { type BookPageDto, bookTotals, type BookTotalsDto, listPolicies, type PolicyRowDto } from "./query";
import { deleteBookView, saveBookView } from "./views";

/*
 * Server actions of the book (architecture §9.2). Each is a public endpoint:
 * it loads the verified membership itself, the data layer parses the input
 * and checks the role, and RLS repeats the rules in the database.
 */

async function member(orgId: unknown) {
  return typeof orgId === "string" ? getMembership(orgId) : null;
}

export async function loadBookPageAction(orgId: unknown, filter: unknown, cursor: unknown): Promise<Result<BookPageDto>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  if (typeof cursor !== "string") {
    return fail("VALIDATION");
  }
  return listPolicies(getDb(), ctx, filter, cursor, { cursorSecret: getServerEnv().BETTER_AUTH_SECRET });
}

/** The footer's count and premium again, after it failed on the page (partial state, 04 §7). */
export async function bookTotalsAction(orgId: unknown, filter: unknown): Promise<Result<BookTotalsDto>> {
  const ctx = await member(orgId);
  return ctx === null ? fail("NOT_FOUND") : bookTotals(getDb(), ctx, filter);
}

export async function policyDetailAction(orgId: unknown, policyId: unknown): Promise<Result<PolicyDetailDto>> {
  const ctx = await member(orgId);
  return ctx === null ? fail("NOT_FOUND") : getPolicyDetail(getDb(), ctx, policyId);
}

export async function createPolicyAction(orgId: unknown, input: unknown): Promise<Result<{ id: string }>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await createPolicy(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}/book`);
  }
  return result;
}

export async function updatePolicyAction(orgId: unknown, input: unknown): Promise<WriteResult<{ id: string }>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await updatePolicy(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}/book`, "layout");
  }
  return result;
}

export async function editPolicyInlineAction(orgId: unknown, input: unknown): Promise<WriteResult<PolicyRowDto>> {
  const ctx = await member(orgId);
  return ctx === null ? fail("NOT_FOUND") : editPolicyInline(getDb(), ctx, input);
}

export async function bulkAssignAdvisorAction(orgId: unknown, input: unknown): Promise<Result<{ updated: number }>> {
  const ctx = await member(orgId);
  return ctx === null ? fail("NOT_FOUND") : bulkAssignAdvisor(getDb(), ctx, input);
}

export async function saveBookViewAction(orgId: unknown, input: unknown): Promise<Result<{ id: string }>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await saveBookView(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}/book`);
  }
  return result;
}

export async function deleteBookViewAction(orgId: unknown, input: unknown): Promise<Result<null>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await deleteBookView(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}/book`);
  }
  return result;
}

/** The policy form's client picker (typo-tolerant; advisors see their own clients). */
export async function lookupClientsAction(orgId: unknown, input: unknown): Promise<Result<ClientOptionDto[]>> {
  const ctx = await member(orgId);
  return ctx === null ? fail("NOT_FOUND") : lookupClients(getDb(), ctx, input);
}
