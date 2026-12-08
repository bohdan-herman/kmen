const SQLSTATE = /^[0-9A-Z]{5}$/;
/** Prisma's own error codes (P1000…P5xxx) look like SQLSTATEs but are not. */
const PRISMA_CODE = /^P[1-9][0-9]{3}$/;

/**
 * Walks an error, its causes and Prisma's driver-adapter details looking for a
 * Postgres SQLSTATE. The driver's `originalCode` wins over any `code`.
 */
export function sqlStateOf(error: unknown): string | undefined {
  const seen = new Set<unknown>();
  const stack: unknown[] = [error];
  let fallback: string | undefined;
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    const record = current as Record<string, unknown>;
    const { originalCode, code } = record;
    if (typeof originalCode === "string" && SQLSTATE.test(originalCode)) {
      return originalCode;
    }
    if (fallback === undefined && typeof code === "string" && SQLSTATE.test(code) && !PRISMA_CODE.test(code)) {
      fallback = code;
    }
    stack.push(record.cause, record.meta, record.driverAdapterError);
  }
  return fallback;
}

/** Postgres "permission denied" or a row-level security violation (SQLSTATE 42501). */
export function isPermissionDenied(error: unknown): boolean {
  return sqlStateOf(error) === "42501";
}
