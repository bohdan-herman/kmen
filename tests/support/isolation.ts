import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Db } from "@/server/db/client";
import type { PrismaClient } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";

import { createAppDb, createOwnerDb } from "./db";
import { type Seed, seedDomain } from "./domain-seed";
import { sqlStateOf } from "./errors";
import { contextFor, createWorld, destroyWorld, type World } from "./fixtures";

export interface IsolationHarness {
  world: () => World;
  seed: () => Seed;
  /** Runs `fn` as `userId` in `orgId` through the runtime path (kmen_app → kmen_user + RLS) and commits. */
  as: <T>(userId: string, orgId: string | null, fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** Like `as`, but always rolls back; reports the value or the error. */
  attempt: <T>(userId: string, orgId: string | null, fn: (tx: Tx) => Promise<T>) => Promise<Outcome<T>>;
  /** Owner access for fixtures and for asserting that nothing changed. */
  owner: () => PrismaClient;
  /** The runtime client (`kmen_app`), for calling feature server functions. */
  db: () => Db;
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

class Rollback<T> extends Error {
  constructor(readonly value: T) {
    super("rollback");
  }
}

/** Registers hooks that build two tenants (and rows in every table) and tear them down after the file. */
export function setupIsolationWorld(): IsolationHarness {
  let owner: PrismaClient;
  let app: Db;
  let world: World;
  let seed: Seed;

  beforeAll(async () => {
    owner = createOwnerDb();
    app = createAppDb();
    world = await createWorld(owner);
    seed = await seedDomain(owner, world);
  });

  afterAll(async () => {
    // `world` is unset when the setup itself failed; that failure is reported instead.
    if (typeof world === "object") {
      await destroyWorld(owner, world);
    }
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  return {
    world: () => world,
    seed: () => seed,
    as: (userId, orgId, fn) => withUserTx(app, contextFor(userId, orgId), fn),
    attempt: async <T>(userId: string, orgId: string | null, fn: (tx: Tx) => Promise<T>): Promise<Outcome<T>> => {
      try {
        await withUserTx(app, contextFor(userId, orgId), async (tx) => {
          throw new Rollback(await fn(tx));
        });
        throw new Error("unreachable: the transaction always rolls back");
      } catch (error) {
        if (error instanceof Rollback) {
          return { ok: true, value: error.value as T };
        }
        return { ok: false, error };
      }
    },
    owner: () => owner,
    db: () => app,
  };
}

/** Members of org X the suite acts as. */
export const ACTORS = ["owner", "manager", "advisorA", "advisorB"] as const;
export type Actor = (typeof ACTORS)[number];

export function actorUserId(world: World, actor: Actor): string {
  switch (actor) {
    case "owner":
      return world.ownerX;
    case "manager":
      return world.managerX;
    case "advisorA":
      return world.advisorX;
    case "advisorB":
      return world.advisorBX;
  }
}

/** What an insert needs to reference: one organisation's fixture rows. */
export interface InsertScope {
  orgId: string;
  userId: string;
  /** The actor's own advisor identity (advisor A's for the owner and the manager). */
  advisorId: string;
  /** The organisation's house book, which has no payout snapshot in the fixture. */
  houseAdvisorId: string;
  periodId: string;
  periodMonth: Date;
  insurerId: string;
  importId: string;
  fileId: string;
  clientId: string;
  policyId: string;
  lineId: string;
  snapshotId: string;
}

function insertScope(world: World, seed: Seed, org: "x" | "y", actor: Actor): InsertScope {
  if (org === "y") {
    return {
      orgId: world.orgY,
      userId: world.ownerY,
      advisorId: world.houseY,
      houseAdvisorId: world.houseY,
      periodId: world.periodY,
      periodMonth: world.periodMonth,
      insurerId: seed.insurers.y,
      importId: seed.imports.y,
      fileId: seed.statementFiles.y,
      clientId: seed.clients.y,
      policyId: seed.policies.y,
      lineId: seed.lines.y,
      snapshotId: seed.payoutSnapshots.y,
    };
  }
  const own = actor === "advisorB" ? "xB" : "xA";
  return {
    orgId: world.orgX,
    userId: actorUserId(world, actor),
    advisorId: actor === "advisorB" ? world.advisorIdB : world.advisorIdA,
    houseAdvisorId: world.houseX,
    periodId: world.periodX,
    periodMonth: world.periodMonth,
    insurerId: seed.insurers.x,
    importId: seed.imports.x,
    fileId: seed.statementFiles.x,
    clientId: seed.clients[own],
    policyId: seed.policies[own],
    lineId: seed.lines[own],
    snapshotId: seed.payoutSnapshots[own],
  };
}

/**
 * How a table may be used. `rows` must contain a `y` row (org Y); every other
 * label is a row of org X. `read`/`update`/`remove` list the X labels each
 * actor may touch; actors left out may touch none. `insert` lists who may add
 * a row to their own organisation.
 */
export interface TableSpec<L extends string> {
  rows: (seed: Seed, world: World) => Record<L | "y", string>;
  list: (tx: Tx) => Promise<string[]>;
  read: Record<Actor, readonly L[]>;
  update: { run: (tx: Tx, key: string) => Promise<number>; allowed: Partial<Record<Actor, readonly L[]>> };
  /**
   * `referenced`: the fixture rows are referenced by other rows, so a delete
   * that RLS lets through stops at a foreign key (23503) instead of removing
   * the row.
   */
  remove: {
    run: (tx: Tx, key: string) => Promise<number>;
    allowed: Partial<Record<Actor, readonly L[]>>;
    referenced?: boolean;
  };
  insert: { run: (tx: Tx, scope: InsertScope) => Promise<unknown>; allowed: readonly Actor[] };
}

/** An update or delete that RLS hides the row from (0 rows) or the privileges forbid (42501). */
function isBlocked(outcome: Outcome<number>): boolean {
  return outcome.ok ? outcome.value === 0 : sqlStateOf(outcome.error) === "42501";
}

/** An insert refused by privileges or RLS (42501) or by a foreign key / same-org guard (23503). */
function isRefusedInsert(outcome: Outcome<number>): boolean {
  return !outcome.ok && ["42501", "23503"].includes(sqlStateOf(outcome.error) ?? "");
}

function isPermitted(outcome: Outcome<number>, referenced: boolean): boolean {
  if (outcome.ok) {
    return outcome.value === 1;
  }
  return referenced && sqlStateOf(outcome.error) === "23503";
}

function describeOutcome(outcome: Outcome<unknown>): string {
  return outcome.ok ? `ok(${String(outcome.value)})` : `error(${sqlStateOf(outcome.error) ?? String(outcome.error)})`;
}

/**
 * The mandatory tenant-isolation spec of one table (architecture §15): every
 * operation × role, inside org X and across to org Y, straight against the
 * database as `kmen_app` with the attacker's RLS context. Mutations always
 * roll back, so the fixture stays intact.
 */
export function describeTableIsolation<L extends string>(table: string, spec: TableSpec<L>): void {
  const h = setupIsolationWorld();

  describe(`${table} — tenant isolation`, () => {
    const rows = () => spec.rows(h.seed(), h.world());
    const visible = async (userId: string, orgId: string | null) => {
      const all = new Set(Object.values<string>(rows()));
      return (await h.as(userId, orgId, spec.list)).filter((key) => all.has(key)).toSorted();
    };

    it.each(ACTORS)("%s reads exactly the rows of org X it is entitled to", async (actor) => {
      const expected = spec.read[actor].map((label) => rows()[label]).toSorted();
      expect(await visible(actorUserId(h.world(), actor), h.world().orgX)).toEqual(expected);
    });

    it("lets org Y's owner read org Y's row (the fixture is real)", async () => {
      expect(await visible(h.world().ownerY, h.world().orgY)).toContain(rows().y);
    });

    it("never shows org Y's row to org X's members or an outsider, whatever org they claim", async () => {
      const { orgX, orgY, outsider } = h.world();
      for (const actor of ACTORS) {
        for (const orgId of [orgX, orgY, null]) {
          expect(await visible(actorUserId(h.world(), actor), orgId)).not.toContain(rows().y);
        }
      }
      for (const orgId of [orgX, orgY, null]) {
        expect(await visible(outsider, orgId)).toEqual([]);
      }
    });

    for (const [operation, rule, referenced] of [
      ["updates", spec.update, false],
      ["deletes", spec.remove, spec.remove.referenced ?? false],
    ] as const) {
      it.each(ACTORS)(`%s ${operation} only the rows of org X it is entitled to`, async (actor) => {
        const userId = actorUserId(h.world(), actor);
        const allowed = new Set<string>(rule.allowed[actor] ?? []);
        for (const [label, key] of Object.entries<string>(rows())) {
          if (label === "y") {
            continue;
          }
          const outcome = await h.attempt(userId, h.world().orgX, (tx) => rule.run(tx, key));
          if (allowed.has(label)) {
            expect(isPermitted(outcome, referenced), `${actor} ${operation} ${label}: ${describeOutcome(outcome)}`).toBe(true);
          } else {
            expect(isBlocked(outcome), `${actor} ${operation} ${label}: ${describeOutcome(outcome)}`).toBe(true);
          }
        }
      });

      it(`never ${operation} org Y's row from org X, whatever org is claimed`, async () => {
        const { orgX, orgY } = h.world();
        for (const actor of ACTORS) {
          for (const orgId of [orgX, orgY]) {
            const outcome = await h.attempt(actorUserId(h.world(), actor), orgId, (tx) => rule.run(tx, rows().y));
            expect(isBlocked(outcome), `${actor} in ${orgId === orgX ? "X" : "Y"}: ${describeOutcome(outcome)}`).toBe(true);
          }
        }
      });
    }

    it.each(ACTORS)("%s inserts into its own organisation only if entitled", async (actor) => {
      const outcome = await h.attempt(actorUserId(h.world(), actor), h.world().orgX, async (tx) => {
        await spec.insert.run(tx, insertScope(h.world(), h.seed(), "x", actor));
        return 1;
      });
      if (spec.insert.allowed.includes(actor)) {
        expect(outcome, describeOutcome(outcome)).toEqual({ ok: true, value: 1 });
      } else {
        expect(isRefusedInsert(outcome), describeOutcome(outcome)).toBe(true);
      }
    });

    it("never inserts a row into org Y from org X, whatever org is claimed", async () => {
      const { orgX, orgY } = h.world();
      for (const actor of ACTORS) {
        for (const orgId of [orgX, orgY]) {
          const outcome = await h.attempt(actorUserId(h.world(), actor), orgId, async (tx) => {
            await spec.insert.run(tx, insertScope(h.world(), h.seed(), "y", actor));
            return 1;
          });
          expect(isRefusedInsert(outcome), `${actor}: ${describeOutcome(outcome)}`).toBe(true);
        }
      }
    });
  });
}

