import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MemberContext, SessionUser } from "@/server/auth/context";

/*
 * Server actions are public HTTP endpoints (architecture §6.4). Each must
 * load the session and the membership itself and refuse before touching the
 * data layer; with them, it passes the verified context and the raw input on.
 */

const auth = vi.hoisted(() => ({
  getRequestContext: vi.fn<() => Promise<SessionUser | null>>(),
  getMembership: vi.fn<(orgId: string) => Promise<MemberContext | null>>(),
}));
const data = vi.hoisted(() => ({
  createOrganization: vi.fn(),
  deleteOrganization: vi.fn(),
  createInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
  acceptInvitation: vi.fn(),
  previewInvitation: vi.fn(),
  updateMemberRole: vi.fn(),
  removeMember: vi.fn(),
}));
const next = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));

vi.mock("@/server/auth/context", () => auth);
vi.mock("@/server/db/client", () => ({ getDb: () => "db" }));
const limits = vi.hoisted(() => ({ auth: vi.fn(() => Promise.resolve({ success: true })) }));
vi.mock("@/server/env", () => ({ getServerEnv: () => ({ APP_URL: "https://kmen.example.dev", RL_AUTH: { limit: limits.auth } }) }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers({ "cf-connecting-ip": "198.18.0.7" })) }));
vi.mock("@/features/orgs/server/organizations", () => ({ createOrganization: data.createOrganization, deleteOrganization: data.deleteOrganization }));
vi.mock("@/features/orgs/server/invitations", () => ({
  createInvitation: data.createInvitation,
  revokeInvitation: data.revokeInvitation,
  acceptInvitation: data.acceptInvitation,
  previewInvitation: data.previewInvitation,
}));
vi.mock("@/features/orgs/server/members", () => ({ updateMemberRole: data.updateMemberRole, removeMember: data.removeMember }));
vi.mock("next/cache", () => ({ revalidatePath: next.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: next.redirect }));

const actions = await import("@/features/orgs/server/actions");

const ORG = "0191f6c2-0000-7000-8000-000000000001";
const user: SessionUser = { userId: "u1", email: "petra@javor.cz", requestId: "r1" };
const member = { userId: "u1", requestId: "r1", orgId: ORG, orgName: "Javor", orgKind: "standard", role: "owner", advisorId: null, membershipId: "m1" } as const;

function form(entries: Record<string, string>): FormData {
  const result = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    result.set(key, value);
  }
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.getRequestContext.mockResolvedValue(null);
  auth.getMembership.mockResolvedValue(null);
});

describe("member actions refuse anyone who is not a member of the organisation", () => {
  const cases = [
    ["createInvitationAction", () => actions.createInvitationAction(ORG, { role: "manager" }), data.createInvitation],
    ["revokeInvitationAction", () => actions.revokeInvitationAction(ORG, { invitationId: ORG }), data.revokeInvitation],
    ["updateMemberRoleAction", () => actions.updateMemberRoleAction(ORG, { membershipId: ORG, role: "manager" }), data.updateMemberRole],
    ["removeMemberAction", () => actions.removeMemberAction(ORG, { membershipId: ORG }), data.removeMember],
  ] as const;

  it.each(cases)("%s answers NOT_FOUND and never reaches the data layer", async (_name, run, layer) => {
    expect(await run()).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(layer).not.toHaveBeenCalled();
  });

  it("treats a non-string organisation id as not found", async () => {
    expect(await actions.removeMemberAction({ evil: true }, { membershipId: ORG })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(auth.getMembership).not.toHaveBeenCalled();
  });

  it.each(cases)("%s passes the verified member and the raw input to the data layer", async (_name, run, layer) => {
    auth.getMembership.mockResolvedValue(member);
    layer.mockResolvedValue({ ok: true, value: null });
    await run();
    expect(layer).toHaveBeenCalledWith("db", member, expect.anything(), ...(layer === data.createInvitation ? ["https://kmen.example.dev"] : []));
    expect(next.revalidatePath).toHaveBeenCalled();
  });
});

describe("organisation actions", () => {
  it("refuses to create an organisation without a session", async () => {
    expect(await actions.createFirstOrganizationAction({ name: "Javor" })).toEqual({ ok: false, code: "UNAUTHENTICATED" });
    expect(data.createOrganization).not.toHaveBeenCalled();
  });

  it("creates the first organisation for the signed-in user", async () => {
    auth.getRequestContext.mockResolvedValue(user);
    data.createOrganization.mockResolvedValue({ ok: true, value: { orgId: ORG } });
    expect(await actions.createFirstOrganizationAction({ name: "Javor" })).toEqual({ ok: true, value: { orgId: ORG } });
    expect(data.createOrganization).toHaveBeenCalledWith("db", user, { name: "Javor" });
  });

  it("form: sends a visitor without a session to sign-in, keeps the name on errors, opens the new organisation", async () => {
    await expect(actions.createOrganizationFormAction({ error: null, name: "" }, form({ name: "Javor" }))).rejects.toThrow("NEXT_REDIRECT /sign-in?next=/app/new");
    auth.getRequestContext.mockResolvedValue(user);
    data.createOrganization.mockResolvedValueOnce({ ok: false, code: "VALIDATION" }).mockResolvedValueOnce({ ok: false, code: "UNAVAILABLE" });
    expect(await actions.createOrganizationFormAction({ error: null, name: "" }, form({ name: "J" }))).toEqual({ error: "VALIDATION", name: "J" });
    expect(await actions.createOrganizationFormAction({ error: null, name: "" }, form({ name: "Javor" }))).toEqual({ error: "FAILED", name: "Javor" });
    data.createOrganization.mockResolvedValue({ ok: true, value: { orgId: ORG } });
    await expect(actions.createOrganizationFormAction({ error: null, name: "" }, form({ name: "Javor" }))).rejects.toThrow(`NEXT_REDIRECT /app/${ORG}`);
  });

  it("delete: refuses non-members, maps refusals, and leaves for /app when done", async () => {
    expect(await actions.deleteOrganizationFormAction({ error: null, confirmName: "" }, form({ orgId: ORG, confirmName: "Javor" }))).toEqual({
      error: "FAILED",
      confirmName: "Javor",
    });
    expect(data.deleteOrganization).not.toHaveBeenCalled();
    auth.getMembership.mockResolvedValue(member);
    for (const [code, error] of [["VALIDATION", "MISMATCH"], ["DEMO_LOCKED", "DEMO_LOCKED"], ["FORBIDDEN", "FAILED"]] as const) {
      data.deleteOrganization.mockResolvedValueOnce({ ok: false, code });
      expect(await actions.deleteOrganizationFormAction({ error: null, confirmName: "" }, form({ orgId: ORG, confirmName: "x" }))).toEqual({
        error,
        confirmName: "x",
      });
    }
    data.deleteOrganization.mockResolvedValue({ ok: true, value: null });
    await expect(actions.deleteOrganizationFormAction({ error: null, confirmName: "" }, form({ orgId: ORG, confirmName: "Javor" }))).rejects.toThrow(
      "NEXT_REDIRECT /app",
    );
    expect(data.deleteOrganization).toHaveBeenLastCalledWith("db", member, { confirmName: "Javor" });
  });
});

describe("acceptInvitationAction", () => {
  it("needs a session, passes only strings as tokens, and opens the organisation", async () => {
    expect(await actions.acceptInvitationAction("token")).toEqual({ ok: false, code: "UNAUTHENTICATED" });
    auth.getRequestContext.mockResolvedValue(user);
    data.acceptInvitation.mockResolvedValueOnce({ ok: false, code: "INVITATION_INVALID" });
    expect(await actions.acceptInvitationAction({ not: "a string" })).toEqual({ ok: false, code: "INVITATION_INVALID" });
    expect(data.acceptInvitation).toHaveBeenLastCalledWith("db", user, "");
    data.acceptInvitation.mockResolvedValue({ ok: true, value: { orgId: ORG } });
    await expect(actions.acceptInvitationAction("token")).rejects.toThrow(`NEXT_REDIRECT /app/${ORG}`);
  });
});

describe("previewInvitationAction", () => {
  it("spends the visitor's per-IP auth budget and passes only strings as tokens", async () => {
    data.previewInvitation.mockResolvedValue({ status: "invalid" });
    expect(await actions.previewInvitationAction({ not: "a string" })).toEqual({ ok: true, value: { status: "invalid" } });
    expect(data.previewInvitation).toHaveBeenLastCalledWith("db", "");
    expect(limits.auth).toHaveBeenLastCalledWith({ key: "auth:198.18.0.7" });
  });

  it("answers RATE_LIMITED without looking the link up", async () => {
    limits.auth.mockResolvedValueOnce({ success: false });
    expect(await actions.previewInvitationAction("token")).toEqual({ ok: false, code: "RATE_LIMITED" });
    expect(data.previewInvitation).not.toHaveBeenCalled();
  });
});
