import "server-only";

import type { Prisma } from "./db/generated/client";
import type { Tx } from "./db/tx";

export interface AuditActor {
  userId: string;
  orgId: string;
  requestId: string;
}

export interface AuditEntry {
  /** e.g. "member.invite", "member.role_change", "org.delete" */
  action: string;
  subjectType: string;
  subjectId?: string;
  /** Codes and ids only — never names, e-mails, amounts or tokens (T-PRIV-01). */
  detail?: Prisma.InputJsonObject;
}

/**
 * Appends one event to `audit_events` in the caller's transaction, as the
 * caller (RLS checks actor and organisation). `createMany` sends no
 * RETURNING, so members who may not read the audit log can still write to it.
 */
export async function recordAudit(tx: Tx, actor: AuditActor, entry: AuditEntry): Promise<void> {
  await tx.auditEvent.createMany({
    data: [
      {
        orgId: actor.orgId,
        actorId: actor.userId,
        action: entry.action,
        subjectType: entry.subjectType,
        subjectId: entry.subjectId ?? null,
        requestId: actor.requestId,
        detail: entry.detail ?? {},
      },
    ],
  });
}
