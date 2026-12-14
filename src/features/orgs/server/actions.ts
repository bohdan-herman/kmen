"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getMembership, getRequestContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { fail, ok, type Result } from "@/server/errors";
import { allowAttempt, clientIp } from "@/server/security/rate-limit";

import {
  acceptInvitation,
  type CreatedInvitationDto,
  createInvitation,
  type InvitationPreviewDto,
  previewInvitation,
  revokeInvitation,
} from "./invitations";
import { removeMember, updateMemberRole } from "./members";
import { type IssuedResetLinkDto, issuePasswordResetLink } from "./password-reset-links";
import { createOrganization, deleteOrganization } from "./organizations";

/*
 * Server actions are public HTTP endpoints (architecture §6.4): each one
 * loads the verified session and membership itself, and the data layer and
 * RLS decide what it may do. Inputs are `unknown` and parsed by the data layer.
 */

async function member(orgId: unknown) {
  return typeof orgId === "string" ? getMembership(orgId) : null;
}

/** Sign-up's second step: the new user's organisation (US-01). */
export async function createFirstOrganizationAction(input: unknown): Promise<Result<{ orgId: string }>> {
  const user = await getRequestContext();
  if (user === null) {
    return fail("UNAUTHENTICATED");
  }
  return createOrganization(getDb(), user, input);
}

export interface CreateOrganizationFormState {
  error: "VALIDATION" | "LIMIT" | "FAILED" | null;
  name: string;
}

/** The "new organisation" page (`useActionState`); redirects into the new organisation. */
export async function createOrganizationFormAction(
  _previous: CreateOrganizationFormState,
  form: FormData,
): Promise<CreateOrganizationFormState> {
  const name = String(form.get("name") ?? "");
  const user = await getRequestContext();
  if (user === null) {
    redirect("/sign-in?next=/app/new");
  }
  const result = await createOrganization(getDb(), user, { name });
  if (!result.ok) {
    const error = result.code === "VALIDATION" ? "VALIDATION" : result.code === "QUOTA_EXCEEDED" ? "LIMIT" : "FAILED";
    return { error, name };
  }
  redirect(`/app/${result.value.orgId}`);
}

export async function createInvitationAction(orgId: unknown, input: unknown): Promise<Result<CreatedInvitationDto>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await createInvitation(getDb(), ctx, input, getServerEnv().APP_URL);
  if (result.ok) {
    revalidatePath(`/app/${ctx.orgId}/settings/members`);
  }
  return result;
}

export async function revokeInvitationAction(orgId: unknown, input: unknown): Promise<Result<null>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await revokeInvitation(getDb(), ctx, input);
  revalidatePath(`/app/${ctx.orgId}/settings/members`);
  return result;
}

/** A password reset link for another member (ADR 0017); limited per owner like the auth endpoints. */
export async function issuePasswordResetLinkAction(orgId: unknown, input: unknown): Promise<Result<IssuedResetLinkDto>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const env = getServerEnv();
  if (!(await allowAttempt(env.RL_AUTH, `reset-issue:${ctx.userId}`))) {
    return fail("RATE_LIMITED");
  }
  return issuePasswordResetLink(getDb(), ctx, input, env.APP_URL);
}

export async function updateMemberRoleAction(orgId: unknown, input: unknown): Promise<Result<null>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await updateMemberRole(getDb(), ctx, input);
  revalidatePath(`/app/${ctx.orgId}`, "layout");
  return result;
}

export async function removeMemberAction(orgId: unknown, input: unknown): Promise<Result<null>> {
  const ctx = await member(orgId);
  if (ctx === null) {
    return fail("NOT_FOUND");
  }
  const result = await removeMember(getDb(), ctx, input);
  revalidatePath(`/app/${ctx.orgId}/settings/members`);
  return result;
}

/** Accepts an invitation and opens the organisation. */
/**
 * The invitation page reads its token from the URL fragment and asks here,
 * in a POST body, what the link says — never in a URL a server or log could
 * see. Shares the per-IP budget of sign-in and sign-up (T-AUTH-01).
 */
export async function previewInvitationAction(token: unknown): Promise<Result<InvitationPreviewDto>> {
  if (!(await allowAttempt(getServerEnv().RL_AUTH, `auth:${clientIp(await headers())}`))) {
    return fail("RATE_LIMITED");
  }
  return ok(await previewInvitation(getDb(), typeof token === "string" ? token : ""));
}

export async function acceptInvitationAction(token: unknown): Promise<Result<null>> {
  const user = await getRequestContext();
  if (user === null) {
    return fail("UNAUTHENTICATED");
  }
  const result = await acceptInvitation(getDb(), user, typeof token === "string" ? token : "");
  if (!result.ok) {
    return result;
  }
  redirect(`/app/${result.value.orgId}`);
}

export interface DeleteOrganizationFormState {
  error: "MISMATCH" | "DEMO_LOCKED" | "FAILED" | null;
  /** What was typed, kept on error (02 §11). */
  confirmName: string;
}

export async function deleteOrganizationFormAction(
  _previous: DeleteOrganizationFormState,
  form: FormData,
): Promise<DeleteOrganizationFormState> {
  const confirmName = String(form.get("confirmName") ?? "");
  const ctx = await member(form.get("orgId"));
  if (ctx === null) {
    return { error: "FAILED", confirmName };
  }
  const result = await deleteOrganization(getDb(), ctx, { confirmName });
  if (!result.ok) {
    return { error: result.code === "VALIDATION" ? "MISMATCH" : result.code === "DEMO_LOCKED" ? "DEMO_LOCKED" : "FAILED", confirmName };
  }
  redirect("/app");
}
