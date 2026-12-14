import { randomUUID } from "node:crypto";

import type { MemberContext } from "@/server/auth/context";
import type { PrismaClient, ProductLine } from "@/server/db/generated/client";

import { canonicalKey } from "@/shared/policy-key";

import { memberCtx } from "../support/contexts";
import { type IsolationHarness, setupIsolationWorld } from "../support/isolation";

/**
 * Shared set-up of the QA suite: the two-tenant world of the isolation suite
 * (org X with owner, manager, advisors A and B; org Y with its owner) plus
 * helpers that create many rows at once as the database owner, so a test can
 * state exactly which rows exist and compare a list against them.
 */

export const CURSOR_SECRET = "qa-cursor-secret-0123456789abcdef0123456789";
export const TODAY = "2026-12-10";

export interface Actors {
  owner: MemberContext;
  manager: MemberContext;
  advisorA: MemberContext;
  advisorB: MemberContext;
  ownerY: MemberContext;
  /** Advisor A's user claiming to be owner of org Y (a forged context). */
  forged: MemberContext;
}

export interface QaHarness extends IsolationHarness {
  actors: () => Actors;
}

export function setupQaWorld(): QaHarness {
  const h = setupIsolationWorld();
  return {
    ...h,
    actors: () => {
      const w = h.world();
      return {
        owner: memberCtx(w.ownerX, w.orgX, "owner", { membershipId: w.membershipOwnerX, advisorId: w.houseX }),
        manager: memberCtx(w.managerX, w.orgX, "manager", { membershipId: w.membershipManagerX }),
        advisorA: memberCtx(w.advisorX, w.orgX, "advisor", { advisorId: w.advisorIdA, membershipId: w.membershipAdvisorX }),
        advisorB: memberCtx(w.advisorBX, w.orgX, "advisor", { advisorId: w.advisorIdB, membershipId: w.membershipAdvisorBX }),
        ownerY: memberCtx(w.ownerY, w.orgY, "owner", { membershipId: w.membershipOwnerY, advisorId: w.houseY }),
        forged: memberCtx(w.advisorX, w.orgY, "owner"),
      };
    },
  };
}

function randomCode(): string {
  return Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");
}

/** A fresh insurer in `orgId` with a random three-letter code (retried on a clash), created as the owner. */
export async function qaInsurer(owner: PrismaClient, orgId: string, name = "QA pojišťovna"): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const shortCode = randomCode();
    if ((await owner.insurer.count({ where: { orgId, shortCode } })) === 0) {
      const row = await owner.insurer.create({ data: { orgId, name, shortCode, statementDayOfMonth: 10 } });
      return row.id;
    }
  }
  throw new Error("no free insurer code after 20 attempts");
}

export interface PolicySpec {
  advisorId: string;
  clientName?: string;
  /** The client's own advisor when it differs from the policy's. */
  clientAdvisorId?: string;
  premiumMinor?: bigint;
  noticeDeadline?: string | null;
  status?: "active" | "ended";
  productLine?: ProductLine;
  policyNumber?: string;
}

/**
 * Policies (one client each) created as the owner in one statement per table,
 * so `created_at`/`updated_at` come from the same transaction clock when the
 * caller wants ties. Returns the policy ids in input order.
 */
export async function qaPolicies(owner: PrismaClient, orgId: string, insurerId: string, specs: readonly PolicySpec[]): Promise<string[]> {
  const tag = randomUUID().slice(0, 8);
  const clients = specs.map((spec, index) => ({
    id: randomUUID(),
    orgId,
    advisorId: spec.clientAdvisorId ?? spec.advisorId,
    kind: "person" as const,
    displayName: spec.clientName ?? `QA klient ${tag} ${String(index).padStart(4, "0")}`,
  }));
  await owner.client.createMany({ data: clients });
  const policies = specs.map((spec, index) => {
    const number = spec.policyNumber ?? `QA-${tag}-${String(index).padStart(5, "0")}`;
    const clientId = clients[index]?.id;
    if (clientId === undefined) {
      throw new Error("unreachable: one client per spec");
    }
    return {
      id: randomUUID(),
      orgId,
      clientId,
      insurerId,
      advisorId: spec.advisorId,
      productLine: spec.productLine ?? ("household" as const),
      policyNumber: number,
      policyKey: canonicalKey(number),
      termKind: "indefinite" as const,
      startDate: new Date("2024-01-01"),
      currentPeriodStart: new Date("2026-01-01"),
      currentPeriodEnd: new Date("2027-01-01"),
      paymentFrequency: "annual" as const,
      premiumAnnualMinor: spec.premiumMinor ?? 100_000n,
      status: spec.status ?? ("active" as const),
      ...(spec.status === "ended" ? { endDate: new Date("2026-06-30"), endReason: "notice_client" as const } : {}),
      noticeDeadline: spec.noticeDeadline === undefined || spec.noticeDeadline === null ? null : new Date(spec.noticeDeadline),
    };
  });
  await owner.policy.createMany({ data: policies });
  return policies.map((policy) => policy.id);
}

/** `n` identical specs. */
export function times<T>(n: number, make: (index: number) => T): T[] {
  return Array.from({ length: n }, (_, index) => make(index));
}
