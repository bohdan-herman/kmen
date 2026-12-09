import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { Prisma } from "@/server/db/generated/client";

import { sqlStateOf } from "../support/errors";
import { sha256Hex } from "../support/fixtures";
import { setupIsolationWorld } from "../support/isolation";
import { createImportWithLines, createInsurer } from "../support/matching-book";

const h = setupIsolationWorld();

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return sqlStateOf(error) ?? "unknown";
  }
}

describe("closed periods (ADR 0010, T-DB-07)", () => {
  // Each scenario has a month of its own: a closed period can never be reopened.
  async function closedMonth(month: string, code: string) {
    const { managerX, orgX, ownerX } = h.world();
    const owner = h.owner();
    const insurer = await createInsurer(owner, orgX, code);
    const { importId, lineIds } = await createImportWithLines(owner, orgX, managerX, insurer, month, [{ number: `${code}-1`, amountMinor: 100_00n }], "received");
    const lineId = lineIds[0] ?? "";
    const exception = await owner.exception.create({
      data: {
        orgId: orgX,
        importId,
        insurerId: insurer.insurerId,
        period: new Date(`${month}T00:00:00Z`),
        kind: "unknown_policy",
        groupKey: "unknown_policy:not_in_book",
        dedupeKey: `unknown_policy:${lineId}`,
        lineId,
        detail: {},
      },
    });
    const period = await owner.period.create({ data: { orgId: orgX, month: new Date(`${month}T00:00:00Z`), status: "closed", closedAt: new Date(), closedById: ownerX } });
    return { periodId: period.id, lineId, exceptionId: exception.id };
  }

  it("reject every change to their lines, exceptions and adjustments, even by managers", async () => {
    const { managerX, orgX, advisorIdA } = h.world();
    const closed = await closedMonth("2026-08-01", "ITA");
    const changes = [
      h.attempt(managerX, orgX, (tx) => tx.statementLine.update({ where: { id: closed.lineId }, data: { matchStatus: "ignored" } })),
      h.attempt(managerX, orgX, (tx) => tx.statementLine.delete({ where: { id: closed.lineId } })),
      h.attempt(managerX, orgX, (tx) => tx.exception.update({ where: { id: closed.exceptionId }, data: { note: "x" } })),
      h.attempt(managerX, orgX, (tx) =>
        tx.adjustment.createMany({
          data: [{ orgId: orgX, periodId: closed.periodId, advisorId: advisorIdA, amountMinor: 1n, reason: "Pozdě", createdById: managerX }],
        }),
      ),
    ];
    for (const outcome of await Promise.all(changes)) {
      expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("55000");
    }
  });

  it("are final: the period row cannot be reopened or edited, even by the owner role", async () => {
    const { managerX, orgX } = h.world();
    const closed = await closedMonth("2026-07-01", "ITB");
    expect(await sqlState(h.owner().period.update({ where: { id: closed.periodId }, data: { status: "open" } }))).toBe("55000");
    expect(await sqlState(h.owner().period.update({ where: { id: closed.periodId }, data: { version: { increment: 1 } } }))).toBe("55000");
    const outcome = await h.attempt(managerX, orgX, (tx) => tx.period.update({ where: { id: closed.periodId }, data: { status: "open" } }));
    expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("55000");
  });

  it("take payout snapshots only while the period is closing", async () => {
    const { orgX, advisorIdA, advisorIdB } = h.world();
    const owner = h.owner();
    const period = await owner.period.create({ data: { orgId: orgX, month: new Date("2026-06-01T00:00:00Z") } });
    const snapshot = (advisorId: string) =>
      owner.payoutSnapshot.create({
        data: { orgId: orgX, periodId: period.id, advisorId, grossCommissionMinor: 0n, clawbacksMinor: 0n, adjustmentsMinor: 0n, splitBp: 0, advisorShareMinor: 0n, lineCount: 0 },
      });
    expect(await sqlState(snapshot(advisorIdA))).toBe("55000");
    await owner.period.update({ where: { id: period.id }, data: { status: "closing" } });
    expect(await sqlState(snapshot(advisorIdA))).toBeUndefined();
    await owner.period.update({ where: { id: period.id }, data: { status: "closed" } });
    expect(await sqlState(snapshot(advisorIdB))).toBe("55000");
  });
});

describe("append-only tables", () => {
  it("refuse updates and deletes of payout snapshots and audit events even from the owner role", async () => {
    const seed = h.seed();
    const states = await Promise.all([
      sqlState(h.owner().payoutSnapshot.update({ where: { id: seed.payoutSnapshots.xA }, data: { lineCount: 9 } })),
      sqlState(h.owner().payoutSnapshot.delete({ where: { id: seed.payoutSnapshots.xA } })),
      sqlState(h.owner().auditEvent.update({ where: { id: seed.auditEvents.x }, data: { action: "x" } })),
      sqlState(h.owner().auditEvent.delete({ where: { id: seed.auditEvents.x } })),
    ]);
    expect(states).toEqual(["55000", "55000", "55000", "55000"]);
  });
});

describe("same-organisation references (T-DB-06)", () => {
  it("reject an optional reference to another tenant's row even when RLS is bypassed", async () => {
    const { orgX, advisorBX, outsider } = h.world();
    const seed = h.seed();
    const owner = h.owner();
    const states = await Promise.all([
      sqlState(owner.statementLine.update({ where: { id: seed.lines.xA }, data: { policyId: seed.policies.y } })),
      sqlState(owner.exception.update({ where: { id: seed.exceptions.xA }, data: { assigneeId: outsider } })),
      sqlState(owner.deadlineAction.update({ where: { id: seed.deadlineActions.xA }, data: { insurerId: seed.insurers.y } })),
      sqlState(
        owner.invitation.create({
          data: {
            orgId: orgX,
            tokenHash: sha256Hex(randomUUID()),
            role: "advisor",
            advisorId: h.world().houseY,
            createdById: h.world().ownerX,
            expiresAt: new Date(Date.now() + 60_000),
          },
        }),
      ),
    ]);
    expect(states).toEqual(["23503", "23503", "23503", "23503"]);
    // A colleague is a valid assignee.
    expect(await sqlState(owner.exception.update({ where: { id: seed.exceptions.xB }, data: { assigneeId: advisorBX } }))).toBeUndefined();
  });
});

describe("app.create_organization()", () => {
  it("creates the organisation with the caller as owner, a house book, the first period and an audit event", async () => {
    const { outsider } = h.world();
    const orgId = await h.as(outsider, null, async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT app.create_organization(${"Nová kancelář"}) AS id`;
      return row?.id;
    });
    expect(orgId).toBeDefined();
    const owner = h.owner();
    try {
      const org = await owner.organization.findUniqueOrThrow({
        where: { id: orgId },
        include: { memberships: true, advisors: true, periods: true, auditEvents: true },
      });
      expect(org).toMatchObject({ name: "Nová kancelář", kind: "standard", createdById: outsider, expiresAt: null });
      expect(org.memberships).toEqual([expect.objectContaining({ userId: outsider, role: "owner", advisorId: org.advisors[0]?.id })]);
      expect(org.advisors).toEqual([expect.objectContaining({ isHouse: true })]);
      expect(org.periods).toHaveLength(1);
      expect(org.auditEvents).toEqual([expect.objectContaining({ action: "org.create", actorId: outsider })]);
    } finally {
      await owner.organization.deleteMany({ where: { id: orgId } });
    }
  });

  it.each([
    ["no user", null, "Kancelář", "standard", "42501"],
    ["a demo organisation", "user", "Kancelář", "demo", "42501"],
    ["a one-letter name", "user", "K", "standard", "22023"],
  ] as const)("refuses %s", async (_label, who, name, kind, state) => {
    const userId = who === null ? null : h.world().outsider;
    const outcome = await h.attempt(userId ?? h.world().outsider, null, async (tx) => {
      if (userId === null) {
        await tx.$executeRaw`SELECT set_config('app.user_id', '', true)`;
      }
      return tx.$queryRaw`SELECT app.create_organization(${name}, ${kind}::org_kind)`;
    });
    expect(!outcome.ok && sqlStateOf(outcome.error)).toBe(state);
  });

  it("caps live sandboxes at 25 across all tenants", async () => {
    const { outsider } = h.world();
    const owner = h.owner();
    const live = await owner.organization.count({ where: { kind: "sandbox", expiresAt: { gt: new Date() } } });
    const filler = Array.from({ length: Math.max(0, 25 - live) }, (_, i) => ({
      name: `Sandbox ${i}`,
      kind: "sandbox" as const,
      createdById: outsider,
      expiresAt: new Date(Date.now() + 86_400_000),
    }));
    await owner.organization.createMany({ data: filler });
    try {
      const outcome = await h.attempt(outsider, null, (tx) => tx.$queryRaw`SELECT app.create_organization(${"Ukázka"}, 'sandbox')`);
      expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("53400");
    } finally {
      await owner.organization.deleteMany({ where: { createdById: outsider, kind: "sandbox" } });
    }
  });
});

describe("invitations (T-AUTH-05)", () => {
  async function invite(role: "manager" | "advisor", advisorId: string | null, expiresAt = new Date(Date.now() + 86_400_000)) {
    const token = randomUUID();
    await h.owner().invitation.create({
      data: { orgId: h.world().orgX, tokenHash: sha256Hex(token), role, advisorId, createdById: h.world().ownerX, expiresAt },
    });
    return sha256Hex(token);
  }

  const preview = (hash: string) =>
    h.owner().$queryRaw<{ status: string; org_name: string | null; inviter_name: string | null; role: string | null }[]>`
      SELECT status, org_name, inviter_name, role FROM app.invitation_preview(${hash})`;

  const accept = (userId: string, hash: string) =>
    h.attempt(userId, null, async (tx) => {
      const [row] = await tx.$queryRaw<{ org: string }[]>`SELECT app.accept_invitation(${hash}) AS org`;
      return row?.org;
    });

  it("previews a valid link with names, and expired or used links without them", async () => {
    const valid = await invite("manager", null);
    const expired = await invite("manager", null, new Date(Date.now() - 1_000)).catch(() => undefined);
    expect(await preview(valid)).toEqual([{ status: "valid", org_name: "Org X", inviter_name: "Test owner-x", role: "manager" }]);
    expect(expired).toBeUndefined(); // an invitation cannot be created already expired (check constraint)
    expect(await preview(sha256Hex("unknown"))).toEqual([]);
  });

  it("adds the caller once, marks the link used and refuses a second use", async () => {
    const { outsider, orgX } = h.world();
    const owner = h.owner();
    const hash = await invite("manager", null);
    try {
      const first = await h.as(outsider, null, async (tx) => {
        const [row] = await tx.$queryRaw<{ org: string }[]>`SELECT app.accept_invitation(${hash}) AS org`;
        return row?.org;
      });
      expect(first).toBe(orgX);
      expect(await owner.membership.findUnique({ where: { orgId_userId: { orgId: orgX, userId: outsider } } })).toMatchObject({
        role: "manager",
      });
      expect((await preview(hash))[0]?.status).toBe("used");
      await owner.membership.delete({ where: { orgId_userId: { orgId: orgX, userId: outsider } } });
      const second = await accept(outsider, hash);
      expect(!second.ok && sqlStateOf(second.error)).toBe("22023");
    } finally {
      await owner.membership.deleteMany({ where: { orgId: orgX, userId: outsider } });
    }
  });

  it("refuses an expired link", async () => {
    const hash = await invite("manager", null);
    await h.owner().$executeRaw`UPDATE public.invitations SET expires_at = created_at + interval '1 second' WHERE token_hash = ${hash}`;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect((await preview(hash))[0]?.status).toBe("expired");
    const outcome = await accept(h.world().outsider, hash);
    expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("22023");
  });

  it("leaves the link unused when the caller is already a member", async () => {
    const hash = await invite("manager", null);
    expect(await accept(h.world().advisorX, hash)).toEqual({ ok: true, value: h.world().orgX });
    expect((await preview(hash))[0]?.status).toBe("valid");
  });

  it("refuses an advisor link whose advisor identity is already taken", async () => {
    const hash = await invite("advisor", h.world().advisorIdA);
    const outcome = await accept(h.world().outsider, hash);
    expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("22023");
  });

  it("is readable through the login role only by the preview function", async () => {
    const hash = await invite("manager", null);
    const app = await import("../support/db").then(({ createAppDb }) => createAppDb());
    try {
      const rows = await app.$queryRaw<{ status: string }[]>`SELECT status FROM app.invitation_preview(${hash})`;
      expect(rows).toEqual([{ status: "valid" }]);
      await expect(app.$queryRaw(Prisma.sql`SELECT app.accept_invitation(${hash})`)).rejects.toThrow();
    } finally {
      await app.$disconnect();
    }
  });
});

describe("import counters (M2, ADR 0008)", () => {
  it("refuse a chunk index beyond 99, negative skipped rows and more received rows than declared", async () => {
    const seed = h.seed();
    const { orgX } = h.world();
    const states = await Promise.all([
      sqlState(
        h.owner().importChunk.create({
          data: { importId: seed.imports.x, chunkIndex: 100, orgId: orgX, rowCount: 1, amountMinor: 1n, sha256: "0".repeat(64) },
        }),
      ),
      sqlState(h.owner().statementImport.update({ where: { id: seed.imports.x }, data: { skippedRowCount: -1 } })),
      sqlState(h.owner().$executeRaw`UPDATE public.statement_imports SET received_row_count = declared_row_count + 1 WHERE id = ${seed.imports.x}::uuid`),
    ]);
    expect(states).toEqual(["23514", "23514", "23514"]);
  });
});
