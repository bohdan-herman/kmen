const SQLSTATE = /^[0-9A-Z]{5}$/;
/** Prisma's own error codes (P1000…P5xxx) look like SQLSTATEs but are not. */
const PRISMA_CODE = /^P[1-9][0-9]{3}$/;
/** Raw-query failures (P2010) carry the SQLSTATE only inside their message: "… Code: `42501`. …". */
const SQLSTATE_IN_MESSAGE = /Code: `([0-9A-Z]{5})`/;

export interface DbErrorInfo {
  sqlState: string;
  /** The server's message; may contain data, so it is matched, never logged or shown. */
  message: string;
}

/**
 * The Postgres error behind a Prisma or driver error, found by walking the
 * error, its causes and Prisma's driver-adapter details. The driver's
 * `originalCode` wins over any `code`.
 */
export function dbErrorOf(error: unknown): DbErrorInfo | undefined {
  const seen = new Set<unknown>();
  const stack: unknown[] = [error];
  let fallback: DbErrorInfo | undefined;
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    const record = current as Record<string, unknown>;
    const { originalCode, originalMessage, code, message } = record;
    if (typeof originalCode === "string" && SQLSTATE.test(originalCode)) {
      return { sqlState: originalCode, message: typeof originalMessage === "string" ? originalMessage : "" };
    }
    const text = typeof message === "string" ? message : "";
    if (fallback === undefined && typeof code === "string" && SQLSTATE.test(code) && !PRISMA_CODE.test(code)) {
      fallback = { sqlState: code, message: text };
    }
    const inMessage = SQLSTATE_IN_MESSAGE.exec(text)?.[1];
    if (fallback === undefined && inMessage !== undefined) {
      fallback = { sqlState: inMessage, message: text };
    }
    stack.push(record.cause, record.meta, record.driverAdapterError);
  }
  return fallback;
}

export function sqlStateOf(error: unknown): string | undefined {
  return dbErrorOf(error)?.sqlState;
}
