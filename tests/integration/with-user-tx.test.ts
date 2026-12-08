import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDb, type Db } from "@/server/db/client";
import type { PrismaClient } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";

import { appDatabaseUrl, createOwnerDb, createPooledAppDb } from "../support/db";
import { isPermissionDenied } from "../support/errors";
import { contextFor, createWorld, destroyWorld, type World } from "../support/fixtures";

interface SessionState {
  role: string;
  userId: string | null;
  orgId: string | null;
  requestId: string | null;
  pid: number;
}

/** What the connection looks like right now, without touching any table. */
async function sessionState(client: Db | Tx): Promise<SessionState> {
  const [row] = await client.$queryRaw<SessionState[]>`
    SELECT current_user AS role,
           nullif(current_setting('app.user_id', true), '') AS "userId",
           nullif(current_setting('app.org_id', true), '') AS "orgId",
           nullif(current_setting('app.request_id', true), '') AS "requestId",
           pg_backend_pid() AS pid`;
  if (row === undefined) {
    throw new Error("no row");
  }
  return row;
}

async function visibleOrgIds(tx: Tx): Promise<string[]> {
  const orgs = await tx.organization.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  return orgs.map((org) => org.id);
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let owner: PrismaClient;
let world: World;

beforeAll(async () => {
  owner = createOwnerDb();
  world = await createWorld(owner);
});

afterAll(async () => {
  await destroyWorld(owner, world);
  await owner.$disconnect();
});

describe("kmen_app outside withUserTx", () => {
  it("is denied on organizations (fails closed)", async () => {
    const db = createDb(appDatabaseUrl());
    try {
      const error: unknown = await db.organization.findMany().catch((caught: unknown) => caught);
      expect(isPermissionDenied(error)).toBe(true);
    } finally {
      await db.$disconnect();
    }
  });

  it("is denied on every domain table through raw SQL too", async () => {
    const db = createDb(appDatabaseUrl());
    try {
      for (const query of [
        db.$queryRaw`SELECT 1 FROM public.organizations`,
        db.$queryRaw`SELECT 1 FROM public.memberships`,
        db.$queryRaw`SELECT 1 FROM public.profiles`,
      ]) {
        const error: unknown = await query.catch((caught: unknown) => caught);
        expect(isPermissionDenied(error)).toBe(true);
      }
    } finally {
      await db.$disconnect();
    }
  });
});

describe("withUserTx", () => {
  it("runs as kmen_user with the user, org and request in the transaction context", async () => {
    const db = createDb(appDatabaseUrl());
    try {
      const ctx = contextFor(world.ownerX, world.orgX);
      const state = await withUserTx(db, ctx, sessionState);
      expect(state).toMatchObject({
        role: "kmen_user",
        userId: world.ownerX,
        orgId: world.orgX,
        requestId: ctx.requestId,
      });
    } finally {
      await db.$disconnect();
    }
  });

  it("leaves app.org_id empty when no organisation is chosen", async () => {
    const db = createDb(appDatabaseUrl());
    try {
      const state = await withUserTx(db, contextFor(world.ownerX, null), sessionState);
      expect(state.orgId).toBeNull();
      expect(state.userId).toBe(world.ownerX);
    } finally {
      await db.$disconnect();
    }
  });

  it("returns what the callback returns and applies RLS to its queries", async () => {
    const db = createDb(appDatabaseUrl());
    try {
      const orgIds = await withUserTx(db, contextFor(world.ownerY, world.orgY), visibleOrgIds);
      expect(orgIds).toEqual([world.orgY]);
    } finally {
      await db.$disconnect();
    }
  });

  it("rejects a malformed context before touching the database", async () => {
    const db = createDb(appDatabaseUrl());
    try {
      await expect(withUserTx(db, { userId: "not-a-uuid", orgId: null, requestId: "r" }, sessionState)).rejects.toThrow();
      await expect(withUserTx(db, { userId: world.ownerX, orgId: "x", requestId: "r" }, sessionState)).rejects.toThrow();
    } finally {
      await db.$disconnect();
    }
  });

  it("resets the role and context on a reused connection after COMMIT", async () => {
    const db = createPooledAppDb(1);
    try {
      const inside = await withUserTx(db, contextFor(world.ownerX, world.orgX), sessionState);
      const after = await sessionState(db);
      expect(after.pid).toBe(inside.pid);
      expect(after).toMatchObject({ role: "kmen_app", userId: null, orgId: null, requestId: null });
    } finally {
      await db.$disconnect();
    }
  });

  it("resets the role and context on a reused connection after ROLLBACK", async () => {
    const db = createPooledAppDb(1);
    try {
      let pidInside = 0;
      await expect(
        withUserTx(db, contextFor(world.ownerX, world.orgX), async (tx) => {
          pidInside = (await sessionState(tx)).pid;
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      const after = await sessionState(db);
      expect(after.pid).toBe(pidInside);
      expect(after).toMatchObject({ role: "kmen_app", userId: null, orgId: null });
    } finally {
      await db.$disconnect();
    }
  });

  it("does not leak one user's context to the next user of the same connection", async () => {
    const db = createPooledAppDb(1);
    try {
      const first = await withUserTx(db, contextFor(world.ownerX, world.orgX), async (tx) => ({
        state: await sessionState(tx),
        orgs: await visibleOrgIds(tx),
      }));
      const second = await withUserTx(db, contextFor(world.ownerY, world.orgY), async (tx) => ({
        state: await sessionState(tx),
        orgs: await visibleOrgIds(tx),
      }));
      expect(second.state.pid).toBe(first.state.pid);
      expect(first.orgs).toEqual([world.orgX]);
      expect(second.orgs).toEqual([world.orgY]);
      expect(second.state.userId).toBe(world.ownerY);
    } finally {
      await db.$disconnect();
    }
  });

  it("keeps two interleaved users apart on one pool", async () => {
    const db = createPooledAppDb(2);
    try {
      const bothInside = { x: deferred(), y: deferred() };
      const run = (userId: string, orgId: string, mine: "x" | "y", theirs: "x" | "y") =>
        withUserTx(db, contextFor(userId, orgId), async (tx) => {
          const before = await sessionState(tx);
          bothInside[mine].resolve();
          await bothInside[theirs].promise;
          // Both transactions are open on different connections of one pool now.
          return { before, after: await sessionState(tx), orgs: await visibleOrgIds(tx) };
        });

      const [x, y] = await Promise.all([run(world.ownerX, world.orgX, "x", "y"), run(world.ownerY, world.orgY, "y", "x")]);

      expect(x.before.pid).not.toBe(y.before.pid);
      expect([x.before.userId, x.after.userId]).toEqual([world.ownerX, world.ownerX]);
      expect([y.before.userId, y.after.userId]).toEqual([world.ownerY, world.ownerY]);
      expect(x.orgs).toEqual([world.orgX]);
      expect(y.orgs).toEqual([world.orgY]);
    } finally {
      await db.$disconnect();
    }
  });
});
