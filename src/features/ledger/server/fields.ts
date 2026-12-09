import type { FieldErrors } from "@/server/errors";

/** Names the invalid top-level fields of a form with the code `invalid`; the form words the message. */
export function invalidFields(issues: readonly { path: readonly PropertyKey[] }[]): FieldErrors {
  return Object.fromEntries(issues.map((issue) => [String(issue.path[0] ?? "form"), ["invalid"]]));
}
