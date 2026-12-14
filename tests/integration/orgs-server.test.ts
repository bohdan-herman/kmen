import { describe, expect, it } from "vitest";

import { createInvitation, acceptInvitation, listPendingInvitations, previewInvitation, revokeInvitation } from "@/features/orgs/server/invitations";
import { listMembers, removeMember, updateMemberRole } from "@/features/orgs/server/members";
import { createOrganization, deleteOrganization, listMyOrganizations, loadShell } from "@/features/orgs/server/organizations";
import { sha256Hex } from "@/server/security/tokens";

import { memberCtx, userCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * The organisation feature's data layer — what the server actions call after
 * parsing input and loading the member context. Every function is attacked
 * with a forged context too: org Y's id with an "owner" role the caller does
 * not have there must change and reveal nothing.
 */

const h = setupIsolationWorld();
const db = () => h.db();
const APP_URL = "https://kmen.example.dev";

describe("organisations", () => {
  it("lists only the caller's organisations with the caller's role", async () => {
    const { ownerX, advisorX, outsider, orgX } = h.world();
    expect(await listMyOrganizations(db(), userCtx(ownerX))).toEqual([{ id: orgX, name: "Org X", kind: "standard", role: "owner" }]);
    expect(await listMyOrganizations(db(), userCtx(advisorX))).toEqual([{ id: orgX, name: "Org X", kind: "standard", role: "advisor" }]);
    expect(await listMyOrganizations(db(), userCtx(outsider))).toEqual([]);
  });

  it("loads the shell: the caller's organisations and own profile, never another tenant's", async () => {
    const { advisorX, orgX, orgY } = h.world();
    const shell = await loadShell(db(), memberCtx(advisorX, orgX, "advisor"));
    expect(shell.organizations).toEqual([{ id: orgX, name: "Org X", kind: "standard", role: "advisor" }]);
    expect(shell.profile).toMatchObject({ displayName: "Test advisor-x", isDemo: false });
    const forged = await loadShell(db(), memberCtx(advisorX, orgY, "owner"));
    expect(forged.organizations.map((org) => org.id)).not.toContain(orgY);
  });

  it("creates an organisation owned by the caller, and validates the name", async () => {
    const { outsider } = h.world();
    expect(await createOrganization(db(), userCtx(outsider), { name: " " })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { name: ["invalid"] } });
    const created = await createOrganization(db(), userCtx(outsider), { name: "  Kancelář Nová  " });
    expect(created.ok).toBe(true);
    try {
      expect(await listMyOrganizations(db(), userCtx(outsider))).toEqual([
        { id: created.ok ? created.value.orgId : "", name: "Kancelář Nová", kind: "standard", role: "owner" },
      ]);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: outsider } });
    }
  });

  it("deletes only with the owner role, the typed name and outside the demo", async () => {
    const { outsider } = h.world();
    const created = await createOrganization(db(), userCtx(outsider), { name: "Na smazání" });
    const orgId = created.ok ? created.value.orgId : "";
    const owner = (extra = {}) => memberCtx(outsider, orgId, "owner", { orgName: "Na smazání", ...extra });
    expect(await deleteOrganization(db(), owner(), { confirmName: "Na smaz" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await deleteOrganization(db(), memberCtx(outsider, orgId, "manager", { orgName: "Na smazání" }), { confirmName: "Na smazání" })).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
    await h.owner().profile.update({ where: { id: outsider }, data: { isDemo: true } });
    expect(await deleteOrganization(db(), owner(), { confirmName: "Na smazání" })).toEqual({ ok: false, code: "DEMO_LOCKED" });
    await h.owner().profile.update({ where: { id: outsider }, data: { isDemo: false } });
    expect(await deleteOrganization(db(), owner(), { confirmName: "Na smazání" })).toEqual({ ok: true, value: null });
    expect(await h.owner().organization.findUnique({ where: { id: orgId } })).toBeNull();
  });

  it("cannot delete another tenant's organisation with a forged context", async () => {
    const { ownerX, orgY } = h.world();
    expect(await deleteOrganization(db(), memberCtx(ownerX, orgY, "owner", { orgName: "Org Y" }), { confirmName: "Org Y" })).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(await h.owner().organization.findUnique({ where: { id: orgY } })).not.toBeNull();
  });
});

describe("members", () => {
  it("lists the organisation's members for the owner only", async () => {
    const { ownerX, managerX, orgX } = h.world();
    const result = await listMembers(db(), memberCtx(ownerX, orgX, "owner"));
    expect(result.ok && result.value.members.map((m) => [m.role, m.isYou])).toEqual([
      ["owner", true],
      ["manager", false],
      ["advisor", false],
      ["advisor", false],
    ]);
    expect(result.ok && result.value.members[0]).toMatchObject({ displayName: "Test owner-x", advisorName: "Kancelář X", isHouseAdvisor: true });
    expect(await listMembers(db(), memberCtx(managerX, orgX, "manager"))).toEqual({ ok: false, code: "FORBIDDEN" });
  });

  it("reveals no member of another tenant through a forged context", async () => {
    const { ownerX, orgY } = h.world();
    const result = await listMembers(db(), memberCtx(ownerX, orgY, "owner"));
    expect(result).toEqual({ ok: true, value: { members: [], unlinkedAdvisors: [] } });
  });

  it("changes roles, keeps an owner, and requires an advisor identity", async () => {
    const { ownerX, orgX, membershipOwnerX, membershipManagerX, membershipAdvisorBX } = h.world();
    const owner = memberCtx(ownerX, orgX, "owner");
    expect(await updateMemberRole(db(), owner, { membershipId: membershipOwnerX, role: "manager" })).toEqual({ ok: false, code: "LAST_OWNER" });
    expect(await updateMemberRole(db(), owner, { membershipId: membershipManagerX, role: "advisor" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await updateMemberRole(db(), owner, { membershipId: membershipAdvisorBX, role: "manager" })).toEqual({ ok: true, value: null });
    expect(await updateMemberRole(db(), owner, { membershipId: membershipAdvisorBX, role: "advisor" })).toEqual({ ok: true, value: null });
    const events = await h.owner().auditEvent.findMany({ where: { orgId: orgX, action: "member.role_change" } });
    expect(events).toHaveLength(2);
  });

  it("refuses role changes and removals to non-owners and across tenants", async () => {
    const { ownerX, managerX, orgX, orgY, membershipAdvisorX, membershipOwnerY } = h.world();
    expect(await updateMemberRole(db(), memberCtx(managerX, orgX, "manager"), { membershipId: membershipAdvisorX, role: "manager" })).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
    const forged = memberCtx(ownerX, orgY, "owner");
    expect(await updateMemberRole(db(), forged, { membershipId: membershipOwnerY, role: "manager" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await removeMember(db(), forged, { membershipId: membershipOwnerY })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().membership.findUnique({ where: { id: membershipOwnerY } })).toMatchObject({ role: "owner" });
  });

  it("does not remove the last owner", async () => {
    const { ownerX, orgX, membershipOwnerX } = h.world();
    expect(await removeMember(db(), memberCtx(ownerX, orgX, "owner"), { membershipId: membershipOwnerX })).toEqual({ ok: false, code: "LAST_OWNER" });
  });
});

describe("invitations", () => {
  it("creates a single-use link whose token is never stored, and lists it as pending", async () => {
    const { ownerX, orgX } = h.world();
    const owner = memberCtx(ownerX, orgX, "owner");
    const created = await createInvitation(db(), owner, { role: "manager" }, APP_URL);
    if (!created.ok) {
      throw new Error(created.code);
    }
    const url = new URL(created.value.url);
    // The token travels in the fragment, which browsers never send to a server (T-AUTH-05).
    expect(url.pathname).toBe("/invite");
    expect(url.search).toBe("");
    const token = url.hash.slice(1);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = await h.owner().invitation.findUniqueOrThrow({ where: { id: created.value.invitationId } });
    expect(stored.tokenHash).toBe(await sha256Hex(token));
    expect(stored.tokenHash).not.toContain(token);
    const pending = await listPendingInvitations(db(), owner);
    expect(pending.ok && pending.value.map((i) => i.id)).toContain(created.value.invitationId);
  });

  it("binds advisor links to a new or an unlinked identity, never to a taken one", async () => {
    const { ownerX, orgX, advisorIdA } = h.world();
    const owner = memberCtx(ownerX, orgX, "owner");
    const withNew = await createInvitation(db(), owner, { role: "advisor", newAdvisorName: "Jana Horáková" }, APP_URL);
    expect(withNew.ok).toBe(true);
    const advisor = await h.owner().advisor.findFirst({ where: { orgId: orgX, displayName: "Jana Horáková" } });
    expect(advisor).not.toBeNull();
    expect(await createInvitation(db(), owner, { role: "advisor", advisorId: advisor?.id }, APP_URL)).toMatchObject({ ok: true });
    expect(await createInvitation(db(), owner, { role: "advisor", advisorId: advisorIdA }, APP_URL)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createInvitation(db(), owner, { role: "advisor" }, APP_URL)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createInvitation(db(), owner, { role: "owner" }, APP_URL)).toMatchObject({ ok: false, code: "VALIDATION" });
  });

  it("keeps an optional «Pro koho» label for the owner's pending list, never in the preview", async () => {
    const { ownerX, orgX } = h.world();
    const owner = memberCtx(ownerX, orgX, "owner");
    const labelled = await createInvitation(db(), owner, { role: "manager", label: "  Lenka Marková  " }, APP_URL);
    const blank = await createInvitation(db(), owner, { role: "manager", label: "   " }, APP_URL);
    if (!labelled.ok || !blank.ok) {
      throw new Error("invitation not created");
    }
    const pending = await listPendingInvitations(db(), owner);
    const byId = new Map(pending.ok ? pending.value.map((i) => [i.id, i.label]) : []);
    expect(byId.get(labelled.value.invitationId)).toBe("Lenka Marková");
    expect(byId.get(blank.value.invitationId)).toBeNull();
    const token = new URL(labelled.value.url).hash.slice(1);
    expect(JSON.stringify(await previewInvitation(db(), token))).not.toContain("Lenka");
    expect(await createInvitation(db(), owner, { role: "manager", label: "x".repeat(81) }, APP_URL)).toEqual({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { label: ["invalid"] },
    });
  });

  it("enforces the label's length in the database too", async () => {
    const { ownerX, orgX } = h.world();
    const row = { orgId: orgX, role: "manager" as const, createdById: ownerX, expiresAt: new Date(Date.now() + 3_600_000) };
    await expect(h.owner().invitation.create({ data: { ...row, tokenHash: await sha256Hex("label-long"), label: "x".repeat(81) } })).rejects.toThrow(
      /invitations_label_chk/,
    );
    await expect(h.owner().invitation.create({ data: { ...row, tokenHash: await sha256Hex("label-blank"), label: "  " } })).rejects.toThrow(
      /invitations_label_chk/,
    );
  });

  it("refuses non-owners and never creates an invitation in another tenant", async () => {
    const { ownerX, managerX, orgX, orgY } = h.world();
    expect(await createInvitation(db(), memberCtx(managerX, orgX, "manager"), { role: "manager" }, APP_URL)).toEqual({ ok: false, code: "FORBIDDEN" });
    await expect(createInvitation(db(), memberCtx(ownerX, orgY, "owner"), { role: "manager" }, APP_URL)).rejects.toThrow();
    expect(await h.owner().invitation.count({ where: { orgId: orgY, createdById: ownerX } })).toBe(0);
  });

  it("previews, accepts once, and then reports the link as used", async () => {
    const { ownerX, outsider, orgX } = h.world();
    const created = await createInvitation(db(), memberCtx(ownerX, orgX, "owner"), { role: "manager" }, APP_URL);
    const token = created.ok ? new URL(created.value.url).hash.slice(1) : "";
    expect(await previewInvitation(db(), token)).toMatchObject({ status: "valid", orgName: "Org X", inviterName: "Test owner-x", role: "manager" });
    try {
      expect(await acceptInvitation(db(), userCtx(outsider), token)).toEqual({ ok: true, value: { orgId: orgX } });
      expect(await previewInvitation(db(), token)).toEqual({ status: "used" });
      await h.owner().membership.deleteMany({ where: { orgId: orgX, userId: outsider } });
      expect(await acceptInvitation(db(), userCtx(outsider), token)).toEqual({ ok: false, code: "INVITATION_INVALID" });
    } finally {
      await h.owner().membership.deleteMany({ where: { orgId: orgX, userId: outsider } });
    }
  });

  it("treats malformed and unknown tokens as invalid without querying with them", async () => {
    const { outsider } = h.world();
    expect(await previewInvitation(db(), "not-a-token")).toEqual({ status: "invalid" });
    expect(await previewInvitation(db(), "A".repeat(43))).toEqual({ status: "invalid" });
    expect(await acceptInvitation(db(), userCtx(outsider), "x' OR 1=1 --")).toEqual({ ok: false, code: "INVITATION_INVALID" });
  });

  it("revokes a pending invitation once, and never another tenant's", async () => {
    const { ownerX, ownerY, orgX, orgY } = h.world();
    const created = await createInvitation(db(), memberCtx(ownerX, orgX, "owner"), { role: "manager" }, APP_URL);
    const id = created.ok ? created.value.invitationId : "";
    const theirs = await createInvitation(db(), memberCtx(ownerY, orgY, "owner"), { role: "manager" }, APP_URL);
    const theirId = theirs.ok ? theirs.value.invitationId : "";
    expect(await revokeInvitation(db(), memberCtx(ownerX, orgY, "owner"), { invitationId: theirId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await revokeInvitation(db(), memberCtx(ownerX, orgX, "owner"), { invitationId: theirId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await revokeInvitation(db(), memberCtx(ownerX, orgX, "owner"), { invitationId: id })).toEqual({ ok: true, value: null });
    expect(await revokeInvitation(db(), memberCtx(ownerX, orgX, "owner"), { invitationId: id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().invitation.count({ where: { id: theirId } })).toBe(1);
  });

  it("retires the unused identity of a revoked advisor invitation, never one with a book (QA-50)", async () => {
    const { ownerX, orgX } = h.world();
    const owner = memberCtx(ownerX, orgX, "owner");
    const fresh = await createInvitation(db(), owner, { role: "advisor", newAdvisorName: "Nepoužitý Poradce" }, APP_URL);
    const freshId = fresh.ok ? fresh.value.invitationId : "";
    const unused = await h.owner().invitation.findUniqueOrThrow({ where: { id: freshId }, select: { advisorId: true } });
    expect(await revokeInvitation(db(), owner, { invitationId: freshId })).toEqual({ ok: true, value: null });
    expect(await h.owner().advisor.findUniqueOrThrow({ where: { id: unused.advisorId ?? "" }, select: { active: true } })).toEqual({ active: false });

    // An unlinked identity that already holds clients keeps them and stays active.
    const withBook = await h.owner().advisor.create({ data: { orgId: orgX, displayName: "Poradce s klienty" } });
    await h.owner().client.create({ data: { orgId: orgX, advisorId: withBook.id, kind: "person", displayName: "Klient Poradce" } });
    const bound = await createInvitation(db(), owner, { role: "advisor", advisorId: withBook.id }, APP_URL);
    expect(await revokeInvitation(db(), owner, { invitationId: bound.ok ? bound.value.invitationId : "" })).toEqual({ ok: true, value: null });
    expect(await h.owner().advisor.findUniqueOrThrow({ where: { id: withBook.id }, select: { active: true } })).toEqual({ active: true });
  });
});
