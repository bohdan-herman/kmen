import type { z } from "zod";

/**
 * zod issues → `{ "path.to.field": ["code"] }`, the typed shape forms map onto
 * their fields (ADR 0014). Schemas give their own messages as snake_case
 * codes (`start_after_period`); zod's built-in English messages become
 * `invalid`, so no library text ever reaches the UI.
 */
export function fieldErrorsOf(error: z.ZodError): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String).join(".");
    const code = /^[a-z_]+$/.test(issue.message) ? issue.message : "invalid";
    const list = errors[path] ?? [];
    if (!list.includes(code)) {
      list.push(code);
    }
    errors[path] = list;
  }
  return errors;
}
