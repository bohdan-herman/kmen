import { describe, expect, it } from "vitest";

import { getBookOptions } from "@/features/book/server/detail";
import { createSandbox, deleteExpiredSandbox, seedProgress } from "@/features/demo/server/sandbox";
import { previewPasswordReset } from "@/features/account/server/password-reset";
import { acceptInvitation, createInvitation, listPendingInvitations, previewInvitation, revokeInvitation } from "@/features/orgs/server/invitations";
import { listMembers, removeMember, updateMemberRole } from "@/features/orgs/server/members";
import { issuePasswordResetLink } from "@/features/orgs/server/password-reset-links";
import { createOrganization, deleteOrganization, listMyOrganizations } from "@/features/orgs/server/organizations";
import type { MemberContext } from "@/server/auth/context";
import type { Result } from "@/server/errors";

import { FakeQueue } from "../support/bindings";
import { memberCtx, userCtx } from "../support/contexts";
import { dropOrg, qaMembership, qaOrg, qaUser } from "./support-orgs";
import { setupQaWorld } from "./support";

/**
 * Organisations, members, invitations, password-reset links and sandboxes
 * (US-01…04, architecture §6.2/§9.2, 04-screens §11/§11.1, ADR 0017): list
 * contents and order, role rules, single use and expiry, tenant isolation.
 * Tests that change memberships build their own small organisation.
 */

const h = setupQaWorld();
const APP_URL = "https://kmen.example.dev";

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

/** Moves an invitation eight days into the past (expires_at must stay after created_at). */
async function expireInvitation(id: string): Promise<void> {
  const day = 86_400_000;
  await h.owner().invitation.update({ where: { id }, data: { createdAt: new Date(Date.now() - 8 * day), expiresAt: new Date(Date.now() - day) } });
}

function tokenOf(url: string): string {
  return new URL(url).hash.slice(1);
}

describe("organisations: create, list mine, delete", () => {
  it("lists every organisation the user belongs to, by name, with the role held there", async () => {
    const a = await qaOrg(h.owner());
    const b = await qaOrg(h.owner());
    const userId = await qaUser(h.owner(), "QA dvojí člen");
    try {
      await qaMembership(h.owner(), a, userId, "manager");
      await qaMembership(h.owner(), b, userId, "advisor");
      const mine = await listMyOrganizations(h.db(), userCtx(userId));
      const expected = [
        { id: a.orgId, name: a.name, kind: "standard", role: "manager" },
        { id: b.orgId, name: b.name, kind: "standard", role: "advisor" },
      ].toSorted((x, y) => (x.name < y.name ? -1 : 1));
      expect(mine).toEqual(expected);
    } finally {
      await dropOrg(h.owner(), a, [userId]);
      await dropOrg(h.owner(), b);
    }
  });

  it("validates the name at both ends of 2–120 characters after trimming", async () => {
    const userId = await qaUser(h.owner(), "QA zakladatel");
    try {
      expect(await createOrganization(h.db(), userCtx(userId), { name: " a " })).toMatchObject({ ok: false, code: "VALIDATION" });
      expect(await createOrganization(h.db(), userCtx(userId), { name: "x".repeat(121) })).toMatchObject({ ok: false, code: "VALIDATION" });
      expect(await createOrganization(h.db(), userCtx(userId), { name: "ab" })).toMatchObject({ ok: true });
      expect(await createOrganization(h.db(), userCtx(userId), { name: "y".repeat(120) })).toMatchObject({ ok: true });
      const mine = await listMyOrganizations(h.db(), userCtx(userId));
      expect(mine.map((org) => [org.name.length, org.role, org.kind])).toEqual([
        [2, "owner", "standard"],
        [120, "owner", "standard"],
      ]);
      // The new organisation starts with a house advisor and an open period (app.create_organization).
      const orgId = mine[0]?.id ?? "";
      expect(await h.owner().advisor.count({ where: { orgId, isHouse: true } })).toBe(1);
      expect(await h.owner().period.count({ where: { orgId, status: "open" } })).toBe(1);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: userId } });
      await h.owner().user.deleteMany({ where: { id: userId } });
    }
  });

  it("keeps a demo account out of new organisations", async () => {
    const userId = await qaUser(h.owner(), "QA demo");
    await h.owner().profile.update({ where: { id: userId }, data: { isDemo: true } });
    try {
      expect(await createOrganization(h.db(), userCtx(userId), { name: "Skutečná kancelář" })).toEqual({ ok: false, code: "DEMO_LOCKED" });
      expect(await createSandbox(h.db(), userCtx(userId), new FakeQueue().asBinding())).toEqual({ ok: false, code: "DEMO_LOCKED" });
      expect(await h.owner().organization.count({ where: { createdById: userId } })).toBe(0);
    } finally {
      await h.owner().user.deleteMany({ where: { id: userId } });
    }
  });

  it("deletes for the owner with the exact name (spaces trimmed, case kept); others and other tenants are refused", async () => {
    const org = await qaOrg(h.owner(), [{ name: "QA manažer", role: "manager" }]);
    try {
      const [manager] = org.members;
      expect(await deleteOrganization(h.db(), manager?.ctx ?? org.owner.ctx, { confirmName: org.name })).toEqual({ ok: false, code: "FORBIDDEN" });
      expect(await deleteOrganization(h.db(), org.owner.ctx, { confirmName: org.name.toUpperCase() })).toMatchObject({ ok: false, code: "VALIDATION" });
      // A forged context for this org (Y's owner claiming ownership here) deletes nothing.
      const forged = memberCtx(h.world().ownerY, org.orgId, "owner", { orgName: org.name });
      expect(await deleteOrganization(h.db(), forged, { confirmName: org.name })).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await deleteOrganization(h.db(), org.owner.ctx, { confirmName: `  ${org.name}  ` })).toEqual({ ok: true, value: null });
      expect(await h.owner().organization.findUnique({ where: { id: org.orgId } })).toBeNull();
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});

describe("members: list, role changes, removal", () => {
  it("lists every member once, owners first, then managers and advisors, names in Czech order", async () => {
    const org = await qaOrg(h.owner(), [
      { name: "Chalupa Jan", role: "advisor" },
      { name: "Hrubý Petr", role: "advisor" },
      { name: "Čapek Karel", role: "advisor" },
      { name: "Cibulka Ota", role: "advisor" },
      { name: "Šimek Jiří", role: "manager" },
      { name: "Adámek Libor", role: "manager" },
    ]);
    try {
      const page = unwrap(await listMembers(h.db(), org.owner.ctx));
      expect(page.members).toHaveLength(7);
      expect(page.members.map((m) => [m.role, m.displayName])).toEqual([
        ["owner", "QA vlastník"],
        ["manager", "Adámek Libor"],
        ["manager", "Šimek Jiří"],
        ["advisor", "Cibulka Ota"],
        ["advisor", "Čapek Karel"],
        ["advisor", "Hrubý Petr"],
        ["advisor", "Chalupa Jan"],
      ]);
      expect(page.members.filter((m) => m.isYou).map((m) => m.userId)).toEqual([org.owner.userId]);
      expect(page.members.find((m) => m.isYou)).toMatchObject({ isHouseAdvisor: true, advisorName: "Kancelář" });
      for (const member of org.members) {
        expect(await listMembers(h.db(), member.ctx)).toEqual({ ok: false, code: "FORBIDDEN" });
      }
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("offers only active, unlinked, non-house identities for an advisor invitation", async () => {
    const org = await qaOrg(h.owner(), [{ name: "QA poradce", role: "advisor" }]);
    try {
      const free = await h.owner().advisor.create({ data: { orgId: org.orgId, displayName: "Volný poradce" } });
      await h.owner().advisor.create({ data: { orgId: org.orgId, displayName: "Neaktivní poradce", active: false } });
      const page = unwrap(await listMembers(h.db(), org.owner.ctx));
      expect(page.unlinkedAdvisors).toEqual([{ id: free.id, displayName: "Volný poradce" }]);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("changes roles while an owner remains; an owner may step down when another owner exists", async () => {
    const org = await qaOrg(h.owner(), [
      { name: "QA druhý", role: "manager" },
      { name: "QA poradce", role: "advisor" },
    ]);
    try {
      const [second, advisor] = org.members;
      if (second === undefined || advisor === undefined) {
        throw new Error("members missing");
      }
      expect(await updateMemberRole(h.db(), org.owner.ctx, { membershipId: second.membershipId, role: "owner" })).toEqual({ ok: true, value: null });
      // The first owner steps down: allowed, there is another owner.
      expect(await updateMemberRole(h.db(), org.owner.ctx, { membershipId: org.owner.membershipId, role: "manager" })).toEqual({ ok: true, value: null });
      const secondOwner = memberCtx(second.userId, org.orgId, "owner", { membershipId: second.membershipId, orgName: org.name });
      expect(await updateMemberRole(h.db(), secondOwner, { membershipId: second.membershipId, role: "manager" })).toEqual({ ok: false, code: "LAST_OWNER" });
      expect(await updateMemberRole(h.db(), secondOwner, { membershipId: advisor.membershipId, role: "manager" })).toEqual({ ok: true, value: null });
      const roles = await h.owner().membership.findMany({ where: { orgId: org.orgId }, select: { userId: true, role: true } });
      expect(new Map(roles.map((row) => [row.userId, row.role]))).toEqual(
        new Map([
          [org.owner.userId, "manager"],
          [second.userId, "owner"],
          [advisor.userId, "manager"],
        ]),
      );
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("removes a member once; their advisor identity and book stay and the identity can be invited again", async () => {
    const org = await qaOrg(h.owner(), [
      { name: "QA odchází", role: "advisor" },
      { name: "QA manažer", role: "manager" },
    ]);
    try {
      const [leaving, manager] = org.members;
      if (leaving === undefined || manager === undefined || leaving.advisorId === null) {
        throw new Error("members missing");
      }
      const client = await h.owner().client.create({ data: { orgId: org.orgId, advisorId: leaving.advisorId, kind: "person", displayName: "Klient odcházejícího" } });
      expect(await removeMember(h.db(), manager.ctx, { membershipId: leaving.membershipId })).toEqual({ ok: false, code: "FORBIDDEN" });
      expect(await removeMember(h.db(), org.owner.ctx, { membershipId: leaving.membershipId })).toEqual({ ok: true, value: null });
      expect(await removeMember(h.db(), org.owner.ctx, { membershipId: leaving.membershipId })).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await h.owner().client.count({ where: { id: client.id, advisorId: leaving.advisorId } })).toBe(1);
      const page = unwrap(await listMembers(h.db(), org.owner.ctx));
      expect(page.members.map((m) => m.userId)).not.toContain(leaving.userId);
      expect(page.unlinkedAdvisors.map((a) => a.id)).toContain(leaving.advisorId);
      expect(await listMyOrganizations(h.db(), userCtx(leaving.userId))).toEqual([]);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("refuses membership changes in the shared demo, even to its owner", async () => {
    const org = await qaOrg(h.owner(), [{ name: "QA demo poradce", role: "advisor" }]);
    try {
      const demoOwner = { ...org.owner.ctx, orgKind: "demo" as const };
      const [advisor] = org.members;
      expect(await updateMemberRole(h.db(), demoOwner, { membershipId: advisor?.membershipId, role: "manager" })).toEqual({ ok: false, code: "DEMO_LOCKED" });
      expect(await removeMember(h.db(), demoOwner, { membershipId: advisor?.membershipId })).toEqual({ ok: false, code: "DEMO_LOCKED" });
      expect(await createInvitation(h.db(), demoOwner, { role: "manager" }, APP_URL)).toEqual({ ok: false, code: "DEMO_LOCKED" });
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});

describe("invitations: pending list, expiry, single use", () => {
  it("lists only pending invitations, newest first; accepted, expired and revoked ones are gone", async () => {
    const org = await qaOrg(h.owner());
    const joiner = await qaUser(h.owner(), "QA nováček");
    try {
      const first = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "manager", label: "První" }, APP_URL));
      const second = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "advisor", newAdvisorName: "Nový Poradce" }, APP_URL));
      const third = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "manager", label: "Třetí" }, APP_URL));
      const accepted = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "manager" }, APP_URL));
      const expired = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "manager" }, APP_URL));
      await expireInvitation(expired.invitationId);
      unwrap(await acceptInvitation(h.db(), userCtx(joiner), tokenOf(accepted.url)));
      unwrap(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: first.invitationId }));
      const pending = unwrap(await listPendingInvitations(h.db(), org.owner.ctx));
      expect(pending.map((i) => i.id)).toEqual([third.invitationId, second.invitationId]);
      expect(pending.map((i) => [i.role, i.label, i.advisorName])).toEqual([
        ["manager", "Třetí", null],
        ["advisor", null, "Nový Poradce"],
      ]);
      // Revoking an accepted or already revoked invitation changes nothing.
      expect(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: accepted.invitationId })).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: first.invitationId })).toEqual({ ok: false, code: "NOT_FOUND" });
      // Other tenants see none of them.
      expect(unwrap(await listPendingInvitations(h.db(), h.actors().ownerY)).map((i) => i.id)).not.toContain(third.invitationId);
    } finally {
      await dropOrg(h.owner(), org, [joiner]);
    }
  });

  it("refuses an expired link on accept and says so in the preview", async () => {
    const org = await qaOrg(h.owner());
    const joiner = await qaUser(h.owner(), "QA pozdě");
    try {
      const created = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "manager" }, APP_URL));
      await expireInvitation(created.invitationId);
      expect(await previewInvitation(h.db(), tokenOf(created.url))).toMatchObject({ status: "expired" });
      expect(await acceptInvitation(h.db(), userCtx(joiner), tokenOf(created.url))).toEqual({ ok: false, code: "INVITATION_INVALID" });
      expect(await h.owner().membership.count({ where: { orgId: org.orgId, userId: joiner } })).toBe(0);
    } finally {
      await dropOrg(h.owner(), org, [joiner]);
    }
  });

  it("lets exactly one of two people accept the same link at the same time", async () => {
    const org = await qaOrg(h.owner());
    const [one, two] = [await qaUser(h.owner(), "QA první"), await qaUser(h.owner(), "QA druhý")];
    try {
      const created = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "manager" }, APP_URL));
      const outcomes = await Promise.all([acceptInvitation(h.db(), userCtx(one), tokenOf(created.url)), acceptInvitation(h.db(), userCtx(two), tokenOf(created.url))]);
      expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
      expect(outcomes.filter((outcome) => !outcome.ok)).toEqual([{ ok: false, code: "INVITATION_INVALID" }]);
      expect(await h.owner().membership.count({ where: { orgId: org.orgId, userId: { in: [one, two] } } })).toBe(1);
    } finally {
      await dropOrg(h.owner(), org, [one, two]);
    }
  });

  it("an accepted advisor invitation makes an advisor of that identity, who then appears in the member list", async () => {
    const org = await qaOrg(h.owner());
    const joiner = await qaUser(h.owner(), "QA Horáková Jana");
    try {
      const created = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "advisor", newAdvisorName: "Jana Horáková" }, APP_URL));
      expect(await previewInvitation(h.db(), tokenOf(created.url))).toMatchObject({ status: "valid", role: "advisor", advisorName: "Jana Horáková", orgName: org.name });
      unwrap(await acceptInvitation(h.db(), userCtx(joiner), tokenOf(created.url)));
      const page = unwrap(await listMembers(h.db(), org.owner.ctx));
      expect(page.members.find((m) => m.userId === joiner)).toMatchObject({ role: "advisor", advisorName: "Jana Horáková", isHouseAdvisor: false });
      expect(page.unlinkedAdvisors.map((a) => a.displayName)).not.toContain("Jana Horáková");
    } finally {
      await dropOrg(h.owner(), org, [joiner]);
    }
  });

  it("QA-50: revoking an advisor invitation that created a new identity does not leave that identity behind", async () => {
    const org = await qaOrg(h.owner());
    try {
      const created = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "advisor", newAdvisorName: "Překlep Poradce" }, APP_URL));
      unwrap(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: created.invitationId }));
      // The identity was never used: no membership, no client, no policy. It should not linger in pickers.
      const page = unwrap(await listMembers(h.db(), org.owner.ctx));
      expect(page.unlinkedAdvisors.map((a) => a.displayName)).not.toContain("Překlep Poradce");
      // Nor in the book's advisor filter and policy form (there is no way to rename or remove an identity).
      const options = await getBookOptions(h.db(), org.owner.ctx);
      expect(options.advisors.map((a) => a.name)).not.toContain("Překlep Poradce");
      expect(await h.owner().advisor.count({ where: { orgId: org.orgId, displayName: "Překlep Poradce", active: true } })).toBe(0);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});

describe("password-reset links", () => {
  it("a link stops working once the member is removed from the organisation", async () => {
    const org = await qaOrg(h.owner(), [{ name: "QA zapomnětlivý", role: "manager" }]);
    try {
      const [member] = org.members;
      if (member === undefined) {
        throw new Error("member missing");
      }
      const issued = unwrap(await issuePasswordResetLink(h.db(), org.owner.ctx, { membershipId: member.membershipId }, APP_URL));
      expect(await previewPasswordReset(h.db(), tokenOf(issued.url))).toMatchObject({ status: "valid" });
      unwrap(await removeMember(h.db(), org.owner.ctx, { membershipId: member.membershipId }));
      expect(await previewPasswordReset(h.db(), tokenOf(issued.url))).toEqual({ status: "invalid" });
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("a second link replaces the first; managers and other tenants cannot issue one", async () => {
    const org = await qaOrg(h.owner(), [
      { name: "QA heslo", role: "advisor" },
      { name: "QA manažer", role: "manager" },
    ]);
    try {
      const [member, manager] = org.members;
      if (member === undefined || manager === undefined) {
        throw new Error("members missing");
      }
      const first = unwrap(await issuePasswordResetLink(h.db(), org.owner.ctx, { membershipId: member.membershipId }, APP_URL));
      const second = unwrap(await issuePasswordResetLink(h.db(), org.owner.ctx, { membershipId: member.membershipId }, APP_URL));
      expect(await previewPasswordReset(h.db(), tokenOf(first.url))).toEqual({ status: "invalid" });
      expect(await previewPasswordReset(h.db(), tokenOf(second.url))).toMatchObject({ status: "valid" });
      expect(await issuePasswordResetLink(h.db(), manager.ctx, { membershipId: member.membershipId }, APP_URL)).toEqual({ ok: false, code: "FORBIDDEN" });
      expect(await issuePasswordResetLink(h.db(), h.actors().ownerY, { membershipId: member.membershipId }, APP_URL)).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await h.owner().passwordResetLink.count({ where: { userId: member.userId, usedAt: null } })).toBe(1);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});

describe("sandboxes", () => {
  it("the nightly task deletes only expired sandboxes, never a standard organisation", async () => {
    const org = await qaOrg(h.owner());
    const owner = h.owner();
    // An expired timestamp on a standard organisation must not make it deletable.
    await owner.organization.update({ where: { id: org.orgId }, data: { expiresAt: new Date(Date.now() - 86_400_000) } });
    const sandbox = await owner.organization.create({ data: { name: "QA ukázka", kind: "sandbox", createdById: org.owner.userId, expiresAt: new Date(Date.now() - 1000) } });
    await owner.membership.create({ data: { orgId: sandbox.id, userId: org.owner.userId, role: "owner" } });
    try {
      const ownerRef = (orgId: string) => ({ org_id: orgId, owner_user_id: org.owner.userId });
      expect(await deleteExpiredSandbox(h.db(), ownerRef(org.orgId), new Date())).toBe(0);
      expect(await listMyOrganizations(h.db(), userCtx(org.owner.userId))).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: sandbox.id, kind: "sandbox", role: "owner" })]),
      );
      expect(await deleteExpiredSandbox(h.db(), ownerRef(sandbox.id), new Date())).toBe(1);
      expect(await owner.organization.findUnique({ where: { id: org.orgId } })).not.toBeNull();
    } finally {
      await owner.organization.deleteMany({ where: { id: sandbox.id } });
      await dropOrg(owner, org);
    }
  });

  it("reports no seed progress for an organisation without a seed job, and none to advisors", async () => {
    const advisor: MemberContext = h.actors().advisorA;
    expect(await seedProgress(h.db(), h.actors().owner)).toBeNull();
    expect(await seedProgress(h.db(), advisor)).toBeNull();
  });
});
