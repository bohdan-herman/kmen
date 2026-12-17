import { sqlStateOf } from "@/server/db/errors";

export { sqlStateOf };

/** Postgres "permission denied" or a row-level security violation (SQLSTATE 42501). */
export function isPermissionDenied(error: unknown): boolean {
  return sqlStateOf(error) === "42501";
}
