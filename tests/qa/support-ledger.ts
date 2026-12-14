import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@/server/db/generated/client";
import { canonicalKey } from "@/shared/policy-key";

/**
 * Fixtures of the ledger and deadlines QA files, created as the database
 * owner so each test states exactly which policies, lines and actions exist.
 */

export interface DeadlinePolicySpec {
  advisorId: string;
  insurerId: string;
  /** The client's advisor when it differs from the policy's. */
  clientAdvisorId?: string;
  /** Renewal: the stored send-by date (the list reads it, it does not recompute it). */
  sendBy?: string;
  /** Ended policies (clawback expected): the end date. */
  endedOn?: string;
  termKind?: "indefinite" | "fixed_auto_renew" | "fixed";
}

/** One client and one policy; returns the policy id and its period end (part of the renewal subject key). */
export async function deadlinePolicy(owner: PrismaClient, orgId: string, spec: DeadlinePolicySpec): Promise<{ id: string; periodEnd: string }> {
  const tag = randomUUID().slice(0, 8).toUpperCase();
  const client = await owner.client.create({
    data: { orgId, advisorId: spec.clientAdvisorId ?? spec.advisorId, kind: "person", displayName: `Termín ${tag}` },
  });
  const sendBy = spec.sendBy ?? "2031-06-01";
  // Period end ≈ seven weeks after send-by (six weeks of notice plus the working-day margin).
  const periodEnd = new Date(new Date(`${sendBy}T00:00:00Z`).getTime() + 50 * 86_400_000).toISOString().slice(0, 10);
  const ended = spec.endedOn !== undefined;
  const number = `DL-${tag}`;
  const policy = await owner.policy.create({
    data: {
      orgId,
      clientId: client.id,
      insurerId: spec.insurerId,
      advisorId: spec.advisorId,
      productLine: "household",
      policyNumber: number,
      policyKey: canonicalKey(number),
      termKind: spec.termKind ?? "indefinite",
      startDate: new Date("2028-01-01"),
      currentPeriodStart: new Date(new Date(`${periodEnd}T00:00:00Z`).getTime() - 365 * 86_400_000),
      currentPeriodEnd: new Date(`${periodEnd}T00:00:00Z`),
      paymentFrequency: "annual",
      premiumAnnualMinor: 300_000n,
      status: ended ? "ended" : "active",
      endDate: ended ? new Date(`${spec.endedOn}T00:00:00Z`) : spec.termKind === "fixed" ? new Date(`${periodEnd}T00:00:00Z`) : null,
      endReason: ended ? "notice_client" : null,
      noticeDeadline: ended ? null : new Date(new Date(`${sendBy}T00:00:00Z`).getTime() + 7 * 86_400_000),
      sendByDate: ended ? null : new Date(`${sendBy}T00:00:00Z`),
    },
  });
  return { id: policy.id, periodEnd };
}
