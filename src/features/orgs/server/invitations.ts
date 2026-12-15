import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext, UserContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { MemberRole } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { randomToken, sha256Hex } from "@/server/security/tokens";

import { createInvitationInput, type CreateInvitationInput, invitationIdInput, invitationTokenSchema } from "../schemas";
import { isDemoProfile } from "./organizations";

/** Invitation links work for 7 days and once (US-02, T-AUTH-05). */
export const INVITATION_TTL_DAYS = 7;

export interface CreatedInvitationDto {
  invitationId: string;
  /**
   * Shown once to the owner; only its SHA-256 is stored. The token is in the
   * fragment (`/invite#<token>`), so it never reaches a server log.
   */
  url: string;
  expiresAt: Date;
}

export interface PendingInvitationDto {
  id: string;
  role: MemberRole;
  /** "Pro koho", owner-only. */
  label: string | null;
  advisorName: string | null;
  createdAt: Date;
  expiresAt: Date;
}

export type InvitationPreviewDto =
  | { status: "valid"; orgName: string; inviterName: string | null; role: MemberRole; advisorName: string | null; expiresAt: Date }
  | { status: "expired"; expiresAt: Date }
  | { status: "used" }
  | { status: "invalid" };

/** The advisor identity an advisor invitation binds: an unlinked one of this org, or a new one. */
async function bindAdvisor(tx: Tx, member: MemberContext, input: CreateInvitationInput): Promise<string | null | "INVALID"> {
  if (input.role !== "advisor") {
    return null;
  }
  if (input.newAdvisorName !== undefined) {
    const created = await tx.advisor.create({
      data: { orgId: member.orgId, displayName: input.newAdvisorName },
      select: { id: true },
    });
    return created.id;
  }
  const existing = await tx.advisor.findFirst({
    where: { id: input.advisorId, orgId: member.orgId, isHouse: false, memberships: { none: {} } },
    select: { id: true },
  });
  return existing?.id ?? "INVALID";
}

/**
 * The identity a revoked invitation was bound to leaves the pickers when
 * nothing uses it — no login, no other pending invitation, and no history
 * at all: no client, policy, split, statement line, exception, payout,
 * adjustment or deadline action (QA-50, QA-54). Identities are never deleted
 * (payouts reference them), so it is deactivated; one that was ever used
 * stays as it is.
 */
async function retireUnusedAdvisor(tx: Tx, member: MemberContext, advisorId: string): Promise<void> {
  await tx.advisor.updateMany({
    where: {
      id: advisorId,
      orgId: member.orgId,
      isHouse: false,
      active: true,
      memberships: { none: {} },
      invitations: { none: {} },
      clients: { none: {} },
      policies: { none: {} },
      splits: { none: {} },
      lines: { none: {} },
      exceptions: { none: {} },
      payoutSnapshots: { none: {} },
      adjustments: { none: {} },
      deadlineActions: { none: {} },
    },
    data: { active: false },
  });
}

/** Creates a single-use invitation link (owner only, US-02). */
export async function createInvitation(
  db: Db,
  member: MemberContext,
  raw: unknown,
  appUrl: string,
): Promise<Result<CreatedInvitationDto>> {
  const input = createInvitationInput.safeParse(raw);
  if (!input.success) {
    const field = input.error.issues[0]?.path[0] === "label" ? "label" : "advisorId";
    return fail("VALIDATION", { [field]: ["invalid"] });
  }
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  // The shared demo keeps its two accounts until the nightly reset (T-DEMO-02).
  if (member.orgKind === "demo") {
    return fail("DEMO_LOCKED");
  }
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);
  const created = await withUserTx(db, member, async (tx) => {
    const advisorId = await bindAdvisor(tx, member, input.data);
    if (advisorId === "INVALID") {
      return null;
    }
    const invitation = await tx.invitation.create({
      data: {
        orgId: member.orgId,
        tokenHash,
        role: input.data.role,
        advisorId,
        label: input.data.label ?? null,
        createdById: member.userId,
        expiresAt,
      },
      select: { id: true },
    });
    await recordAudit(tx, member, {
      action: "member.invite",
      subjectType: "invitation",
      subjectId: invitation.id,
      detail: { role: input.data.role },
    });
    return invitation;
  });
  if (created === null) {
    return fail("VALIDATION", { advisorId: ["invalid"] });
  }
  return ok({ invitationId: created.id, url: new URL(`/invite#${token}`, appUrl).toString(), expiresAt });
}

/** Invitations not yet accepted and not expired (owner only). */
export async function listPendingInvitations(db: Db, member: MemberContext): Promise<Result<PendingInvitationDto[]>> {
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  const rows = await withUserTx(db, member, (tx) =>
    tx.invitation.findMany({
      where: { orgId: member.orgId, acceptedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, role: true, label: true, createdAt: true, expiresAt: true, advisor: { select: { displayName: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
  );
  return ok(rows.map(({ advisor, ...row }) => ({ ...row, advisorName: advisor?.displayName ?? null })));
}

/** Revokes a pending invitation (owner only). */
export async function revokeInvitation(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const input = invitationIdInput.safeParse(raw);
  if (!input.success) {
    return fail("VALIDATION");
  }
  if (member.role !== "owner") {
    return fail("FORBIDDEN");
  }
  // The shared demo keeps its two accounts until the nightly reset (T-DEMO-02).
  if (member.orgKind === "demo") {
    return fail("DEMO_LOCKED");
  }
  const revoked = await withUserTx(db, member, async (tx) => {
    const invitation = await tx.invitation.findFirst({
      where: { id: input.data.invitationId, orgId: member.orgId, acceptedAt: null },
      select: { advisorId: true },
    });
    const { count } = await tx.invitation.deleteMany({
      where: { id: input.data.invitationId, orgId: member.orgId, acceptedAt: null },
    });
    if (count !== 1) {
      return false;
    }
    if (invitation?.advisorId != null) {
      await retireUnusedAdvisor(tx, member, invitation.advisorId);
    }
    await recordAudit(tx, member, { action: "member.invite_revoke", subjectType: "invitation", subjectId: input.data.invitationId });
    return true;
  });
  return revoked ? ok(null) : fail("NOT_FOUND");
}

interface PreviewRow {
  status: "valid" | "expired" | "used";
  org_name: string | null;
  inviter_name: string | null;
  role: MemberRole | null;
  advisor_name: string | null;
  expires_at: Date;
}

/**
 * What an invitation link says before the visitor has an account. Runs as the
 * login role through the read-only `app.invitation_preview()` — like the
 * maintenance functions, it is not a user-scoped query; knowing the 256-bit
 * token is the capability.
 */
export async function previewInvitation(db: Db, token: string): Promise<InvitationPreviewDto> {
  if (!invitationTokenSchema.safeParse(token).success) {
    return { status: "invalid" };
  }
  const [row] = await db.$queryRaw<PreviewRow[]>`
    SELECT status, org_name, inviter_name, role, advisor_name, expires_at
    FROM app.invitation_preview(${await sha256Hex(token)})`;
  if (row === undefined) {
    return { status: "invalid" };
  }
  if (row.status === "expired") {
    return { status: "expired", expiresAt: row.expires_at };
  }
  if (row.status === "used" || row.org_name === null || row.role === null) {
    return { status: "used" };
  }
  return {
    status: "valid",
    orgName: row.org_name,
    inviterName: row.inviter_name,
    role: row.role,
    advisorName: row.advisor_name,
    expiresAt: row.expires_at,
  };
}

/** Accepts an invitation for the signed-in user (US-02); returns the organisation to open. */
export async function acceptInvitation(db: Db, user: UserContext, token: string): Promise<Result<{ orgId: string }>> {
  if (!invitationTokenSchema.safeParse(token).success) {
    return fail("INVITATION_INVALID");
  }
  const tokenHash = await sha256Hex(token);
  try {
    const orgId = await withUserTx(db, { ...user, orgId: null }, async (tx) => {
      // Demo accounts stay in the demo: a real membership would stop the nightly reset (ADR 0019).
      if (await isDemoProfile(tx, user.userId)) {
        return "DEMO_LOCKED" as const;
      }
      const [row] = await tx.$queryRaw<{ org: string }[]>`SELECT app.accept_invitation(${tokenHash}) AS org`;
      return row?.org;
    });
    if (orgId === "DEMO_LOCKED") {
      return fail("DEMO_LOCKED");
    }
    return orgId === undefined ? fail("INVITATION_INVALID") : ok({ orgId });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}
