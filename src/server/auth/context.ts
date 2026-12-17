import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { getDb } from "../db/client";
import type { MemberRole, OrgKind } from "../db/generated/client";
import { withUserTx } from "../db/tx";
import { getServerEnv } from "../env";
import { type Auth, createAuth } from "./better-auth";

/** A verified user: the only source of `app.user_id` (ADR 0004, ADR 0006). */
export interface UserContext {
  userId: string;
  requestId: string;
}

/** The signed-in user as shown to themselves (never logged). */
export interface SessionUser extends UserContext {
  email: string;
}

/** A verified member of the organisation named in the URL. */
export interface MemberContext extends UserContext {
  orgId: string;
  orgName: string;
  orgKind: OrgKind;
  role: MemberRole;
  advisorId: string | null;
  membershipId: string;
}

/** The request's Better Auth instance, built once per render. */
export const getAuth = cache((): Auth => createAuth(getDb(), getServerEnv()));

/** Cloudflare's ray id ties our log lines to the edge request; a UUID locally. */
export async function requestId(): Promise<string> {
  return (await headers()).get("cf-ray") ?? crypto.randomUUID();
}

/**
 * A session slides while it is used (7 days idle, better-auth.ts) but never
 * outlives 30 days from sign-in (SEC-10, ASVS V3.3.2).
 */
export const SESSION_ABSOLUTE_LIFETIME_MS = 30 * 86_400_000;

/**
 * The signed-in user, verified against `auth.sessions` on every request (no
 * cookie cache), or null. Never trusts the proxy's cookie check (T-AZ-01).
 * A session past its absolute lifetime is deleted and counts as none.
 */
export const getRequestContext = cache(async (): Promise<SessionUser | null> => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (session === null) {
    return null;
  }
  if (Date.now() - session.session.createdAt.getTime() > SESSION_ABSOLUTE_LIFETIME_MS) {
    await getDb().session.deleteMany({ where: { id: session.session.id } });
    return null;
  }
  return { userId: session.user.id, email: session.user.email, requestId: await requestId() };
});

/** Pages: the signed-in user, or a redirect to sign-in that comes back here. */
export async function requireUser(returnTo: string): Promise<SessionUser> {
  const user = await getRequestContext();
  if (user === null) {
    redirect(`/sign-in?next=${encodeURIComponent(returnTo)}`);
  }
  return user;
}

/**
 * The caller's membership in `orgId`, read through RLS, or null. A malformed
 * id, a foreign organisation and a missing one all look the same, so ids do
 * not reveal whether an organisation exists (architecture §6.1). The
 * returned `orgId` is the database's canonical lower-case form, never the
 * caller's spelling: storage keys and rate-limit buckets are built from it
 * (SEC-05).
 */
export const getMembership = cache(async (orgId: string): Promise<MemberContext | null> => {
  const user = await getRequestContext();
  if (user === null || !z.uuid().safeParse(orgId).success) {
    return null;
  }
  const membership = await withUserTx(getDb(), { ...user, orgId }, (tx) =>
    tx.membership.findFirst({
      where: { orgId, userId: user.userId },
      select: { id: true, orgId: true, role: true, advisorId: true, org: { select: { name: true, kind: true } } },
    }),
  );
  if (membership === null) {
    return null;
  }
  return {
    userId: user.userId,
    requestId: user.requestId,
    orgId: membership.orgId,
    orgName: membership.org.name,
    orgKind: membership.org.kind,
    role: membership.role,
    advisorId: membership.advisorId,
    membershipId: membership.id,
  };
});

/** Pages under /app/[orgId]: a member, a redirect to sign-in, or 404. */
export async function requireMembership(orgId: string, returnTo: string): Promise<MemberContext> {
  await requireUser(returnTo);
  const member = await getMembership(orgId);
  if (member === null) {
    notFound();
  }
  return member;
}

export function hasRole(member: Pick<MemberContext, "role">, ...roles: MemberRole[]): boolean {
  return roles.includes(member.role);
}
