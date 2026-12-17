import { randomUUID } from "node:crypto";

import { hashPassword, verifyPassword } from "better-auth/crypto";
import { describe, expect, it } from "vitest";

import { insertBook } from "@/features/demo/server/book";
import { resetDemo } from "@/features/demo/server/reset";
import { createSandbox } from "@/features/demo/server/sandbox";
import { DEMO_SEED } from "@/features/demo/seed/brokerage";
import { buildDemo } from "@/features/demo/seed/demo";
import { acceptInvitation, createInvitation, revokeInvitation } from "@/features/orgs/server/invitations";
import { removeMember, updateMemberRole } from "@/features/orgs/server/members";
import { createOrganization, deleteOrganization } from "@/features/orgs/server/organizations";
import { accountLimit } from "@/server/auth/account-limit";
import { createAuth } from "@/server/auth/better-auth";
import { handleAuthRequest } from "@/server/auth/handler";
import { JOB_TX_LIMITS, withUserTx } from "@/server/db/tx";
import { parseServerEnv } from "@/server/env";
import { randomToken, sha256Hex } from "@/server/security/tokens";
import { DEMO_ACCOUNTS, DEMO_ORG_NAME } from "@/shared/demo-accounts";

import { FakeQueue, MemoryBucket } from "../support/bindings";
import { appDatabaseUrl } from "../support/db";
import { memberCtx, userCtx } from "../support/contexts";
import { sqlStateOf } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

/**
 * The shared demo (US-03, ADR 0019): the nightly reset gives the two demo
 * accounts the configured password, replaces the demo organisation with an
 * empty one bound to them and queues the seed. The demo accounts may not
 * leave the demo, and nobody may change its members (T-DEMO-01, T-DEMO-02).
 * The reset replaces every demo organisation, so this is the only test file
 * that runs it.
 */

const h = setupIsolationWorld();
const PASSWORD = "demo-password-for-tests";
const NOW = new Date("2026-12-10T01:30:00Z");
const APP_URL = "https://kmen.example.dev";

async function reset(queue = new FakeQueue()) {
  const orgId = await resetDemo(h.db(), queue.asBinding(), PASSWORD, NOW);
  const owner = h.owner();
  const [manager, advisor] = await Promise.all([
    owner.user.findUniqueOrThrow({ where: { email: DEMO_ACCOUNTS.manager.email }, include: { profile: true, accounts: true } }),
    owner.user.findUniqueOrThrow({ where: { email: DEMO_ACCOUNTS.advisor.email }, include: { profile: true, accounts: true } }),
  ]);
  return { orgId, queue, manager, advisor };
}

describe("nightly demo reset", () => {
  it("creates the demo accounts and an empty demo organisation bound to them, and queues the seed", async () => {
    const { orgId, queue, manager, advisor } = await reset();
    for (const user of [manager, advisor]) {
      expect(user.emailVerified).toBe(true);
      expect(user.profile?.isDemo).toBe(true);
      const [account] = user.accounts.filter((row) => row.providerId === "credential");
      expect(await verifyPassword({ hash: account?.password ?? "", password: PASSWORD })).toBe(true);
    }
    const org = await h.owner().organization.findUniqueOrThrow({
      where: { id: orgId },
      include: { memberships: { include: { advisor: true } }, periods: true },
    });
    expect(org).toMatchObject({ name: DEMO_ORG_NAME, kind: "demo", createdById: manager.id });
    const bound = Object.fromEntries(org.memberships.map((row) => [row.userId, [row.role, row.advisor?.displayName, row.advisor?.isHouse]]));
    expect(bound).toEqual({ [manager.id]: ["owner", DEMO_ACCOUNTS.manager.name, true], [advisor.id]: ["advisor", DEMO_ACCOUNTS.advisor.name, false] });
    expect(org.periods.map((period) => period.status)).toEqual(["open"]);
    expect(queue.sent).toEqual([expect.objectContaining({ type: "seed_sandbox", orgId, actorUserId: manager.id })]);
    expect(await h.owner().jobRun.findFirst({ where: { orgId }, select: { idempotencyKey: true } })).toEqual({ idempotencyKey: `seed:${orgId}:2026-11:book` });
  });

  it("replaces yesterday's demo, so exactly one demo organisation exists", async () => {
    const first = await reset();
    // Yesterday's visitors' sessions go with yesterday's demo (SEC-04); other users keep theirs.
    const { ownerX } = h.world();
    const expiresAt = new Date(Date.now() + 86_400_000);
    await h.owner().session.createMany({
      data: [first.manager.id, first.advisor.id, ownerX].map((userId) => ({ userId, token: `t-${crypto.randomUUID()}`, expiresAt, ipAddress: "198.51.100.7" })),
    });
    const second = await reset();
    expect(second.orgId).not.toBe(first.orgId);
    expect(await h.owner().organization.findMany({ where: { kind: "demo" }, select: { id: true } })).toEqual([{ id: second.orgId }]);
    expect(second.manager.id).toBe(first.manager.id);
    expect(await h.owner().session.count({ where: { userId: { in: [first.manager.id, first.advisor.id] } } })).toBe(0);
    expect(await h.owner().session.count({ where: { userId: ownerX, ipAddress: "198.51.100.7" } })).toBe(1);
  });

  it("refuses to turn an account of a real organisation into a demo account", async () => {
    const { ownerX, outsider } = h.world();
    const demoBefore = await h.owner().organization.findMany({ where: { kind: "demo" }, select: { id: true } });
    const outcome = await h
      .db()
      .$queryRaw`SELECT app.demo_reset(${ownerX}::uuid, ${outsider}::uuid, ${DEMO_ORG_NAME}, ${"Kancelář"}, ${"Poradce"})`
      .then(
        () => null,
        (error: unknown) => sqlStateOf(error),
      );
    expect(outcome).toBe("42501");
    expect(await h.owner().profile.findUniqueOrThrow({ where: { id: ownerX }, select: { isDemo: true } })).toEqual({ isDemo: false });
    expect(await h.owner().organization.findMany({ where: { kind: "demo" }, select: { id: true } })).toEqual(demoBefore);
  });

  it("is not callable on the request path", async () => {
    const { ownerX, outsider } = h.world();
    const outcome = await h.attempt(ownerX, null, (tx) => tx.$queryRaw`SELECT app.demo_reset(${ownerX}::uuid, ${outsider}::uuid, ${"Demo"}, ${"A"}, ${"B"})`);
    expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("42501");
  });

  it("seeds the book onto the advisors the accounts are bound to", async () => {
    const { orgId, manager, advisor } = await reset();
    const ctx = memberCtx(manager.id, orgId, "owner", { orgKind: "demo" });
    const demo = buildDemo({ seed: DEMO_SEED, size: "demo", anchor: "2026-11", zdpzCapMonths: 60 });
    expect(await withUserTx(h.db(), ctx, (tx) => insertBook(tx, ctx, demo.book), JOB_TX_LIMITS)).toBe(true);

    const owner = h.owner();
    const advisors = await owner.advisor.findMany({ where: { orgId }, select: { id: true, displayName: true } });
    expect(new Set(advisors.map((row) => row.displayName)).size).toBe(advisors.length);
    const membership = await owner.membership.findFirstOrThrow({ where: { orgId, userId: advisor.id }, select: { advisorId: true } });
    expect(await owner.policy.count({ where: { orgId, advisorId: membership.advisorId ?? "" } })).toBeGreaterThan(1_000);
  }, 180_000);
});

describe("the demo stays the demo", () => {
  it("refuses demo accounts a new organisation, a sandbox or an invitation elsewhere", async () => {
    const { manager } = await reset();
    const { orgX, ownerX } = h.world();
    const user = userCtx(manager.id);
    expect(await createOrganization(h.db(), user, { name: "Moje kancelář" })).toEqual({ ok: false, code: "DEMO_LOCKED" });
    expect(await createSandbox(h.db(), user, new FakeQueue().asBinding(), NOW)).toEqual({ ok: false, code: "DEMO_LOCKED" });

    const invitation = await createInvitation(h.db(), memberCtx(ownerX, orgX, "owner"), { role: "manager" }, APP_URL);
    if (!invitation.ok) {
      throw new Error(`createInvitation failed: ${invitation.code}`);
    }
    const token = new URL(invitation.value.url).hash.slice(1);
    expect(await acceptInvitation(h.db(), user, token)).toEqual({ ok: false, code: "DEMO_LOCKED" });
    expect(await h.owner().membership.count({ where: { orgId: orgX, userId: manager.id } })).toBe(0);
    expect(await acceptInvitation(h.db(), user, randomToken())).toEqual({ ok: false, code: "DEMO_LOCKED" });
  });

  it("refuses every member change in the demo organisation, even to its owner", async () => {
    const { orgId, manager, advisor } = await reset();
    const owner = h.owner();
    const ctx = memberCtx(manager.id, orgId, "owner", { orgKind: "demo", orgName: DEMO_ORG_NAME });
    const advisorMembership = await owner.membership.findFirstOrThrow({ where: { orgId, userId: advisor.id }, select: { id: true } });
    const pending = await owner.invitation.create({
      data: { orgId, tokenHash: "f".repeat(64), role: "manager", createdById: manager.id, expiresAt: new Date(Date.now() + 86_400_000) },
    });

    expect(await createInvitation(h.db(), ctx, { role: "manager" }, APP_URL)).toEqual({ ok: false, code: "DEMO_LOCKED" });
    expect(await revokeInvitation(h.db(), ctx, { invitationId: pending.id })).toEqual({ ok: false, code: "DEMO_LOCKED" });
    expect(await updateMemberRole(h.db(), ctx, { membershipId: advisorMembership.id, role: "manager" })).toEqual({ ok: false, code: "DEMO_LOCKED" });
    expect(await removeMember(h.db(), ctx, { membershipId: advisorMembership.id })).toEqual({ ok: false, code: "DEMO_LOCKED" });
    expect(await deleteOrganization(h.db(), ctx, { confirmName: DEMO_ORG_NAME })).toMatchObject({ ok: false, code: "DEMO_LOCKED" });

    expect(await owner.membership.findUniqueOrThrow({ where: { id: advisorMembership.id }, select: { role: true } })).toEqual({ role: "advisor" });
    expect(await owner.invitation.count({ where: { id: pending.id } })).toBe(1);
  });
});

describe("the demo lock in SQL (SEC-09)", () => {
  it("refuses a demo account a membership elsewhere, by invitation or by a new organisation, without the app's checks", async () => {
    const { manager } = await reset();
    const { orgX, ownerX } = h.world();
    const tokenHash = await sha256Hex(randomToken());
    const invitation = await h.owner().invitation.create({
      data: { orgId: orgX, tokenHash, role: "manager", createdById: ownerX, expiresAt: new Date(Date.now() + 86_400_000) },
    });
    try {
      const accept = withUserTx(h.db(), { ...userCtx(manager.id), orgId: null }, (tx) => tx.$queryRaw`SELECT app.accept_invitation(${tokenHash})`);
      await expect(accept).rejects.toSatisfy((error) => sqlStateOf(error) === "42501");
      const create = withUserTx(h.db(), { ...userCtx(manager.id), orgId: null }, (tx) => tx.$queryRaw`SELECT app.create_organization('Moje kancelář', 'standard')`);
      await expect(create).rejects.toSatisfy((error) => sqlStateOf(error) === "42501");
      expect(await h.owner().membership.count({ where: { userId: manager.id, org: { kind: { not: "demo" } } } })).toBe(0);
    } finally {
      await h.owner().invitation.delete({ where: { id: invitation.id } });
    }
  });

  it("refuses the demo organisation's owner an invitation in SQL", async () => {
    const { orgId, manager } = await reset();
    const insert = withUserTx(h.db(), memberCtx(manager.id, orgId, "owner"), (tx) =>
      tx.invitation.create({ data: { orgId, tokenHash: "e".repeat(64), role: "manager", createdById: manager.id, expiresAt: new Date(Date.now() + 86_400_000) } }),
    );
    await expect(insert).rejects.toSatisfy((error) => sqlStateOf(error) === "42501");
  });
});

describe("demo sessions keep no client data (SEC-04)", () => {
  it("stores no IP address or user agent for a demo sign-in, and keeps them for anyone else", async () => {
    await reset();
    const origin = "http://localhost:3000";
    const allowAll: RateLimit = { limit: () => Promise.resolve({ success: true }) };
    const auth = createAuth(
      h.db(),
      parseServerEnv({
        APP_ENV: "local",
        APP_URL: origin,
        HYPERDRIVE: { connectionString: appDatabaseUrl() },
        BETTER_AUTH_SECRET: "test-secret-".repeat(4),
        TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
        TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
        RL_AUTH: allowAll,
        RL_INGEST: allowAll,
        STATEMENTS: new MemoryBucket().asBinding(),
        JOBS: new FakeQueue().asBinding(),
      }),
    );
    const other = `sec04-${randomUUID()}@example.com`;
    const user = await h.owner().user.create({ data: { name: "Kontrolní", email: other, emailVerified: true } });
    await h.owner().account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(PASSWORD) } });
    const signIn = async (email: string, ip: string) => {
      const request = new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin, "cf-connecting-ip": ip, "x-forwarded-for": ip, "user-agent": "Prohlizec/1.0" },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      const response = await handleAuthRequest(request, { auth, rateLimit: allowAll, accountLimit: accountLimit(h.db()), appUrl: origin });
      expect(response.status).toBe(200);
    };
    try {
      await signIn(DEMO_ACCOUNTS.manager.email, "198.51.100.41");
      await signIn(other, "198.51.100.42");
      const demoUser = await h.owner().user.findUniqueOrThrow({ where: { email: DEMO_ACCOUNTS.manager.email }, select: { id: true } });
      expect(await h.owner().session.findMany({ where: { userId: demoUser.id }, select: { ipAddress: true, userAgent: true } })).toEqual([{ ipAddress: null, userAgent: null }]);
      expect(await h.owner().session.findMany({ where: { userId: user.id }, select: { ipAddress: true, userAgent: true } })).toEqual([{ ipAddress: "198.51.100.42", userAgent: "Prohlizec/1.0" }]);
    } finally {
      await h.owner().user.delete({ where: { id: user.id } });
    }
  });
});
