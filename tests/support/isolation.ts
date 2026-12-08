import { afterAll, beforeAll } from "vitest";

import { createDb, type Db } from "@/server/db/client";
import type { PrismaClient } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";

import { appDatabaseUrl, createOwnerDb } from "./db";
import { contextFor, createWorld, destroyWorld, type World } from "./fixtures";

export interface IsolationHarness {
  world: () => World;
  /** Runs `fn` as `userId` in `orgId` through the runtime path (kmen_app → kmen_user + RLS). */
  as: <T>(userId: string, orgId: string | null, fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** Owner access for asserting that nothing changed. */
  owner: () => PrismaClient;
}

/** Registers hooks that build two tenants and tear them down after the file. */
export function setupIsolationWorld(): IsolationHarness {
  let owner: PrismaClient;
  let app: Db;
  let world: World;

  beforeAll(async () => {
    owner = createOwnerDb();
    app = createDb(appDatabaseUrl());
    world = await createWorld(owner);
  });

  afterAll(async () => {
    await destroyWorld(owner, world);
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  return {
    world: () => world,
    as: (userId, orgId, fn) => withUserTx(app, contextFor(userId, orgId), fn),
    owner: () => owner,
  };
}
