import { randomUUID } from "node:crypto";

import { verifyPassword } from "better-auth/crypto";
import { afterEach, describe, expect, it } from "vitest";

import { previewPasswordReset, resetPassword } from "@/features/account/server/password-reset";
import { issuePasswordResetLink } from "@/features/orgs/server/password-reset-links";
import { sha256Hex } from "@/server/security/tokens";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * Owner-issued password reset links (ADR 0017, T-AUTH-08): who may issue one,
 * and what using one does. The cross-tenant rule is attacked both through the
 * data layer and straight against the definer function.
 */

const h = setupIsolationWorld();
const db = () => h.db();
const APP_URL = "https://kmen.example.dev";
const NEW_PASSWORD = "kůň skáče přes 4 ploty";
const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
  await h.owner().passwordResetLink.deleteMany({ where: { orgId: { in: [h.world().orgX, h.world().orgY] } } });
});

/** A credential account and a live session for `userId`, removed after the test. */
async function signedInWithPassword(userId: string): Promise<string> {
  const owner = h.owner();
  await owner.account.create({ data: { userId, accountId: userId, providerId: "credential", password: "old-hash" } });
  const session = await owner.session.create({
    data: { userId, token: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) },
  });
  cleanups.push(() => owner.session.deleteMany({ where: { userId } }), () => owner.account.deleteMany({ where: { userId } }));
  return session.id;
}

function tokenOf(url: string): string {
  return new URL(url).hash.slice(1);
}

async function issueForManager(): Promise<string> {
  const { ownerX, orgX, membershipManagerX } = h.world();
  const issued = await issuePasswordResetLink(db(), memberCtx(ownerX, orgX, "owner"), { membershipId: membershipManagerX }, APP_URL);
  if (!issued.ok) {
    throw new Error(issued.code);
  }
  return tokenOf(issued.value.url);
}

describe("issuing", () => {
  it("gives the owner a 24-hour link with the token in the fragment, stored only as a hash, and audited", async () => {
    const { ownerX, orgX, managerX, membershipManagerX } = h.world();
    const issued = await issuePasswordResetLink(db(), memberCtx(ownerX, orgX, "owner"), { membershipId: membershipManagerX }, APP_URL);
    if (!issued.ok) {
      throw new Error(issued.code);
    }
    const url = new URL(issued.value.url);
    expect(url.pathname).toBe("/reset-password");
    expect(url.search).toBe("");
    expect(tokenOf(issued.value.url)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = await h.owner().passwordResetLink.findFirstOrThrow({ where: { userId: managerX } });
    expect(stored).toMatchObject({ orgId: orgX, issuedById: ownerX, usedAt: null, tokenHash: await sha256Hex(tokenOf(issued.value.url)) });
    const lifetime = issued.value.expiresAt.getTime() - stored.createdAt.getTime();
    expect(lifetime).toBeGreaterThan(23.9 * 3_600_000);
    expect(lifetime).toBeLessThanOrEqual(24 * 3_600_000);
    const audit = await h.owner().auditEvent.findFirst({ where: { orgId: orgX, action: "member.password_reset_link", subjectId: stored.id } });
    expect(audit).toMatchObject({ actorId: ownerX, detail: { target: managerX } });
  });

  it("replaces an earlier unused link for the same member", async () => {
    const first = await issueForManager();
    await issueForManager();
    expect(await previewPasswordReset(db(), first)).toEqual({ status: "invalid" });
    expect(await h.owner().passwordResetLink.count({ where: { userId: h.world().managerX } })).toBe(1);
  });

  it("refuses non-owners, the caller's own account and another tenant's member", async () => {
    const { ownerX, managerX, orgX, orgY, membershipOwnerX, membershipAdvisorX, membershipOwnerY } = h.world();
    expect(await issuePasswordResetLink(db(), memberCtx(managerX, orgX, "manager"), { membershipId: membershipAdvisorX }, APP_URL)).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
    expect(await issuePasswordResetLink(db(), memberCtx(ownerX, orgX, "owner"), { membershipId: membershipOwnerX }, APP_URL)).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    // Org Y's member is invisible from org X …
    expect(await issuePasswordResetLink(db(), memberCtx(ownerX, orgX, "owner"), { membershipId: membershipOwnerY }, APP_URL)).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    // … and a forged context claiming ownership of org Y reveals and creates nothing.
    const forged = await issuePasswordResetLink(db(), memberCtx(ownerX, orgY, "owner"), { membershipId: membershipOwnerY }, APP_URL);
    expect(forged.ok).toBe(false);
    expect(await h.owner().passwordResetLink.count({ where: { userId: { in: [ownerX, h.world().ownerY] } } })).toBe(0);
  });

  it("refuses a member who also belongs to an organisation the owner does not own", async () => {
    const { ownerX, orgX, orgY, managerX, membershipManagerX } = h.world();
    const elsewhere = await h.owner().membership.create({ data: { orgId: orgY, userId: managerX, role: "manager" } });
    cleanups.push(() => h.owner().membership.delete({ where: { id: elsewhere.id } }));
    expect(await issuePasswordResetLink(db(), memberCtx(ownerX, orgX, "owner"), { membershipId: membershipManagerX }, APP_URL)).toEqual({
      ok: false,
      code: "RESET_NOT_ALLOWED",
    });
    expect(await h.owner().passwordResetLink.count({ where: { userId: managerX } })).toBe(0);
  });

  it("allows a member of several organisations when the owner owns all of them", async () => {
    const { ownerX, orgX, managerX, membershipManagerX } = h.world();
    const orgZ = await h.owner().organization.create({ data: { name: "Org Z", createdById: ownerX } });
    cleanups.push(() => h.owner().organization.delete({ where: { id: orgZ.id } }));
    await h.owner().membership.createMany({
      data: [
        { orgId: orgZ.id, userId: ownerX, role: "owner" },
        { orgId: orgZ.id, userId: managerX, role: "manager" },
      ],
    });
    const issued = await issuePasswordResetLink(db(), memberCtx(ownerX, orgX, "owner"), { membershipId: membershipManagerX }, APP_URL);
    expect(issued.ok).toBe(true);
  });

  it("is enforced by the database: kmen_user cannot write links, and the function checks the context itself", async () => {
    const { ownerX, orgX, orgY, ownerY, managerX } = h.world();
    const direct = await h.attempt(ownerX, orgX, (tx) =>
      tx.passwordResetLink.create({
        data: { orgId: orgX, userId: managerX, issuedById: ownerX, tokenHash: "a".repeat(64), expiresAt: new Date(Date.now() + 3_600_000) },
      }),
    );
    expect(direct.ok).toBe(false);
    // Owner of X calling the function for org Y's owner, in either org's context.
    for (const orgId of [orgX, orgY]) {
      const outcome = await h.attempt(ownerX, orgId, (tx) => tx.$queryRaw`SELECT * FROM app.issue_password_reset(${ownerY}::uuid, ${"b".repeat(64)})`);
      expect(outcome.ok).toBe(false);
    }
    // The login role cannot call it at all.
    await expect(db().$queryRaw`SELECT * FROM app.issue_password_reset(${managerX}::uuid, ${"c".repeat(64)})`).rejects.toThrow();
    expect(await h.owner().passwordResetLink.count({ where: { userId: { in: [managerX, ownerY] } } })).toBe(0);
  });
});

describe("using a link", () => {
  it("previews the account, sets a Better Auth password hash, ends every session and writes the audit event", async () => {
    const { managerX, orgX } = h.world();
    const sessionId = await signedInWithPassword(managerX);
    const token = await issueForManager();
    const profile = await h.owner().profile.findUniqueOrThrow({ where: { id: managerX } });
    expect(await previewPasswordReset(db(), token)).toEqual({ status: "valid", email: profile.email });

    expect(await resetPassword(db(), { token, password: NEW_PASSWORD }, "req-1")).toEqual({ ok: true, value: null });

    const account = await h.owner().account.findFirstOrThrow({ where: { userId: managerX, providerId: "credential" } });
    expect(await verifyPassword({ hash: account.password ?? "", password: NEW_PASSWORD })).toBe(true);
    expect(await h.owner().session.findUnique({ where: { id: sessionId } })).toBeNull();
    const audit = await h.owner().auditEvent.findFirst({ where: { orgId: orgX, action: "member.password_reset" } });
    expect(audit).toMatchObject({ actorId: managerX, requestId: "req-1" });
    expect(await previewPasswordReset(db(), token)).toEqual({ status: "invalid" });
  });

  it("works once", async () => {
    await signedInWithPassword(h.world().managerX);
    const token = await issueForManager();
    expect((await resetPassword(db(), { token, password: NEW_PASSWORD }, "req")).ok).toBe(true);
    expect(await resetPassword(db(), { token, password: `${NEW_PASSWORD}!` }, "req")).toEqual({ ok: false, code: "RESET_LINK_INVALID" });
  });

  it("stops working after 24 hours", async () => {
    await signedInWithPassword(h.world().managerX);
    const token = await issueForManager();
    await h.owner().$executeRaw`
      UPDATE public.password_reset_links
      SET created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour'
      WHERE token_hash = ${await sha256Hex(token)}`;
    expect(await previewPasswordReset(db(), token)).toEqual({ status: "invalid" });
    expect(await resetPassword(db(), { token, password: NEW_PASSWORD }, "req")).toEqual({ ok: false, code: "RESET_LINK_INVALID" });
  });

  it("stops working when the member joins an organisation the issuer does not own", async () => {
    const { managerX, orgY } = h.world();
    await signedInWithPassword(managerX);
    const token = await issueForManager();
    const elsewhere = await h.owner().membership.create({ data: { orgId: orgY, userId: managerX, role: "manager" } });
    cleanups.push(() => h.owner().membership.delete({ where: { id: elsewhere.id } }));
    expect(await previewPasswordReset(db(), token)).toEqual({ status: "invalid" });
    expect(await resetPassword(db(), { token, password: NEW_PASSWORD }, "req")).toEqual({ ok: false, code: "RESET_LINK_INVALID" });
    const account = await h.owner().account.findFirstOrThrow({ where: { userId: managerX } });
    expect(account.password).toBe("old-hash");
  });

  it("validates the password and the token before any work", async () => {
    await signedInWithPassword(h.world().managerX);
    const token = await issueForManager();
    expect(await resetPassword(db(), { token, password: "short" }, "req")).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { password: ["length"] } });
    expect(await resetPassword(db(), { token, password: "password1234" }, "req")).toEqual({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { password: ["breached"] },
    });
    expect(await resetPassword(db(), { token: "x' OR 1=1 --", password: NEW_PASSWORD }, "req")).toEqual({ ok: false, code: "RESET_LINK_INVALID" });
    expect(await resetPassword(db(), { token: "A".repeat(43), password: NEW_PASSWORD }, "req")).toEqual({ ok: false, code: "RESET_LINK_INVALID" });
    expect(await previewPasswordReset(db(), token)).toMatchObject({ status: "valid" });
  });

  it("is refused by the database for an unknown hash even when called directly", async () => {
    await expect(db().$queryRaw`SELECT app.consume_password_reset(${"d".repeat(64)}, ${"x".repeat(64)}, ${"req"})`).rejects.toThrow(
      /password reset link invalid/,
    );
  });
});
