import "server-only";

import type { MemberContext, UserContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { MemberRole, OrgKind } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { log } from "@/server/log";

import { createOrganizationInput, deleteOrganizationInput } from "../schemas";

/** The shared demo's accounts (profiles.is_demo) may not join or create real organisations. */
export async function isDemoProfile(tx: Tx, userId: string): Promise<boolean> {
  const profile = await tx.profile.findUnique({ where: { id: userId }, select: { isDemo: true } });
  return profile?.isDemo === true;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  kind: OrgKind;
  role: MemberRole;
}

/** The organisations the user belongs to, for the switcher (RLS: own memberships). */
export async function listMyOrganizations(db: Db, user: UserContext): Promise<OrganizationSummary[]> {
  const memberships = await withUserTx(db, { ...user, orgId: null }, (tx) =>
    tx.membership.findMany({
      where: { userId: user.userId },
      select: { role: true, org: { select: { id: true, name: true, kind: true } } },
      orderBy: [{ org: { name: "asc" } }, { org: { id: "asc" } }],
    }),
  );
  return memberships.map(({ role, org }) => ({ id: org.id, name: org.name, kind: org.kind, role }));
}

export interface ShellDto {
  organizations: OrganizationSummary[];
  profile: { displayName: string; email: string; isDemo: boolean };
}

/** Everything the app shell shows (switcher, user menu), in one transaction. */
export async function loadShell(db: Db, member: MemberContext): Promise<ShellDto> {
  const [memberships, profile] = await withUserTx(db, member, (tx) =>
    Promise.all([
      tx.membership.findMany({
        where: { userId: member.userId },
        select: { role: true, org: { select: { id: true, name: true, kind: true } } },
        orderBy: [{ org: { name: "asc" } }, { org: { id: "asc" } }],
      }),
      tx.profile.findUniqueOrThrow({ where: { id: member.userId }, select: { displayName: true, email: true, isDemo: true } }),
    ]),
  );
  return {
    organizations: memberships.map(({ role, org }) => ({ id: org.id, name: org.name, kind: org.kind, role })),
    profile,
  };
}

/**
 * Creates an organisation with the caller as owner (US-01) through
 * `app.create_organization()`, the one path that may insert organisations.
 */
export async function createOrganization(db: Db, user: UserContext, raw: unknown): Promise<Result<{ orgId: string }>> {
  const input = createOrganizationInput.safeParse(raw);
  if (!input.success) {
    return fail("VALIDATION", { name: ["invalid"] });
  }
  try {
    const orgId = await withUserTx(db, { ...user, orgId: null }, async (tx) => {
      // Demo accounts stay in the demo: a real organisation would stop the nightly reset (ADR 0019).
      if (await isDemoProfile(tx, user.userId)) {
        return "DEMO_LOCKED" as const;
      }
      const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT app.create_organization(${input.data.name}) AS id`;
      return row?.id;
    });
    if (orgId === "DEMO_LOCKED") {
      return fail("DEMO_LOCKED");
    }
    if (orgId === undefined) {
      throw new Error("app.create_organization returned no id");
    }
    log.info("org.created", { userId: user.userId, orgId, requestId: user.requestId });
    return ok({ orgId });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}

/**
 * Deletes the organisation and, by cascade, every row it owns (T-PRIV-03).
 * Owner only; never the shared demo (T-DEMO-01); the name must be typed to
 * confirm. Its audit events go with it, so the deletion is logged instead.
 */
export async function deleteOrganization(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const input = deleteOrganizationInput.safeParse(raw);
  if (!input.success) {
    return fail("VALIDATION", { confirmName: ["mismatch"] });
  }
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  if (input.data.confirmName.trim() !== member.orgName) {
    return fail("VALIDATION", { confirmName: ["mismatch"] });
  }
  const outcome = await withUserTx(db, member, async (tx) => {
    if (member.orgKind === "demo" || (await isDemoProfile(tx, member.userId))) {
      return "DEMO_LOCKED" as const;
    }
    const { count } = await tx.organization.deleteMany({ where: { id: member.orgId } });
    return count === 1 ? ("DELETED" as const) : ("NOT_FOUND" as const);
  });
  if (outcome !== "DELETED") {
    return fail(outcome);
  }
  log.info("org.deleted", { userId: member.userId, orgId: member.orgId, requestId: member.requestId });
  return ok(null);
}
