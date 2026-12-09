import "server-only";

import { z } from "zod";

import type { Db } from "./client";
import type { Prisma } from "./generated/client";

export type Tx = Prisma.TransactionClient;

/**
 * Who a transaction acts for. `userId` comes only from a verified session (or
 * a job's recorded actor); `orgId` is null before an organisation is chosen.
 * RLS policies check membership themselves, so a forged `orgId` yields no rows.
 */
export const userContextSchema = z.object({
  userId: z.uuid(),
  orgId: z.uuid().nullable(),
  requestId: z.string().min(1).max(100),
});

export type UserContext = z.infer<typeof userContextSchema>;

/** Prisma's interactive-transaction defaults, stated explicitly (ADR 0004). */
const TX_OPTIONS = { maxWait: 2_000, timeout: 5_000 } as const;

/**
 * Longer limits for background jobs only (ADR 0009, ADR 0011): matching one
 * statement file runs as one transaction with `statement_timeout` ≤ 50 s,
 * below Hyperdrive's 60 s query cap. Requests always use the defaults.
 */
export interface TxLimits {
  timeoutMs: number;
  statementTimeoutMs: number;
}

export const JOB_TX_LIMITS: TxLimits = { timeoutMs: 55_000, statementTimeoutMs: 50_000 };

/**
 * Leaves the login role for the duration of the transaction. `SET LOCAL`
 * reverts at COMMIT or ROLLBACK, so a pooled connection never keeps it.
 */
export async function enterUserRole(tx: Tx): Promise<void> {
  await tx.$executeRaw`SET LOCAL ROLE kmen_user`;
}

/**
 * Runs `fn` in one transaction as `kmen_user` with the RLS context set
 * (ADR 0004). This is the only way to reach domain tables: the login role
 * `kmen_app` holds no privileges on them and fails with "permission denied".
 * The settings are transaction-local (`set_config(…, true)`), so they cannot
 * leak to the next user of the same connection.
 */
export async function withUserTx<T>(db: Db, ctx: UserContext, fn: (tx: Tx) => Promise<T>, limits?: TxLimits): Promise<T> {
  const { userId, orgId, requestId } = userContextSchema.parse(ctx);
  return db.$transaction(
    async (tx) => {
      await enterUserRole(tx);
      await tx.$executeRaw`
        SELECT set_config('app.user_id', ${userId}, true),
               set_config('app.org_id', ${orgId ?? ""}, true),
               set_config('app.request_id', ${requestId}, true)`;
      if (limits !== undefined) {
        await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(limits.statementTimeoutMs)}, true)`;
      }
      return fn(tx);
    },
    limits === undefined ? TX_OPTIONS : { maxWait: TX_OPTIONS.maxWait, timeout: limits.timeoutMs },
  );
}
