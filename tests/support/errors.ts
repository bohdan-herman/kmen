/** Walks an error and its causes/meta looking for Postgres "permission denied" (SQLSTATE 42501). */
export function isPermissionDenied(error: unknown): boolean {
  const seen = new Set<unknown>();
  const stack: unknown[] = [error];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    const record = current as Record<string, unknown>;
    if (record.code === "42501" || record.originalCode === "42501") {
      return true;
    }
    if (typeof record.message === "string" && record.message.includes("permission denied")) {
      return true;
    }
    stack.push(record.cause, record.meta, record.driverAdapterError);
  }
  return false;
}
