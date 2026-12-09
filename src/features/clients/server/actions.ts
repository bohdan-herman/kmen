"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { fail, type Result } from "@/server/errors";

import { type ClientDetailDto, type ClientListDto, createClient, getClientDetail, listClients, updateClient } from "./clients";

/* Server actions of the clients screen: membership loaded here, rules in the data layer and RLS. */

async function member(orgId: unknown) {
  return typeof orgId === "string" ? getMembership(orgId) : null;
}

export async function loadClientsPageAction(orgId: unknown, q: unknown, cursor: unknown): Promise<Result<ClientListDto>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  return listClients(getDb(), ctx, q, typeof cursor === "string" ? cursor : null, getServerEnv().BETTER_AUTH_SECRET);
}

export async function clientDetailAction(orgId: unknown, clientId: unknown): Promise<Result<ClientDetailDto>> {
  const ctx = await member(orgId);
  return ctx === null ? fail("NOT_FOUND") : getClientDetail(getDb(), ctx, clientId);
}

export async function createClientAction(orgId: unknown, input: unknown): Promise<Result<{ id: string }>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await createClient(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}/clients`);
  }
  return result;
}

export async function updateClientAction(orgId: unknown, input: unknown): Promise<Result<{ id: string }>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await updateClient(getDb(), ctx, input);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}/clients`);
  }
  return result;
}
