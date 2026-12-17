import { z } from "@/shared/zod";

import { isIsoDay } from "@/shared/calendar-day";

/** The four kinds of US-50, as the database enum `deadline_kind`. */
export const DEADLINE_KINDS = ["renewal_notice", "statement_overdue", "clawback_expected", "payout_due"] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * Subject keys name what a deadline is about, one action row per subject
 * (`unique (org_id, kind, subject_key)`):
 * - renewal: `policy:{policyId}:{periodEnd}` — a new period is a new deadline;
 * - statement: `insurer:{insurerId}:{YYYY-MM}`;
 * - clawback: `clawback:{policyId}:{endDate}`;
 * - payout: `payout:{YYYY-MM}` (the period paid out).
 */
export const SUBJECT_PATTERNS: Readonly<Record<DeadlineKind, RegExp>> = {
  renewal_notice: new RegExp(`^policy:(${UUID}):(\\d{4}-\\d{2}-\\d{2})$`),
  statement_overdue: new RegExp(`^insurer:(${UUID}):(\\d{4}-\\d{2})$`),
  clawback_expected: new RegExp(`^clawback:(${UUID}):(\\d{4}-\\d{2}-\\d{2})$`),
  payout_due: /^payout:(\d{4}-\d{2})$/,
};

/** `/deadlines?mine=1&kind=…&advisor=…` (04-screens §10 filters). */
export const deadlineFilterSchema = z.object({
  mine: z.boolean().default(false),
  kind: z.enum(DEADLINE_KINDS).nullable().default(null),
  advisor: z.uuid().nullable().default(null),
});

export type DeadlineFilter = z.infer<typeof deadlineFilterSchema>;

export function parseDeadlineSearchParams(params: Record<string, string | string[] | undefined>): DeadlineFilter {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const kind = z.enum(DEADLINE_KINDS).safeParse(one(params.kind));
  const advisor = z.uuid().safeParse(one(params.advisor));
  return { mine: one(params.mine) === "1", kind: kind.success ? kind.data : null, advisor: advisor.success ? advisor.data : null };
}

export function deadlineSearchParams(filter: DeadlineFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.mine) {
    params.set("mine", "1");
  }
  if (filter.kind !== null) {
    params.set("kind", filter.kind);
  }
  if (filter.advisor !== null) {
    params.set("advisor", filter.advisor);
  }
  return params;
}

const isoDay = z.string().refine(isIsoDay, "date_invalid");

/** Done, undo, snooze to a day, assign (managers), note — against the version the user saw (null: no action row yet). */
export const deadlineActionSchema = z
  .object({
    kind: z.enum(DEADLINE_KINDS),
    subjectKey: z.string().max(120),
    version: z.int().min(1).nullable(),
    action: z.discriminatedUnion("op", [
      z.object({ op: z.literal("done") }),
      z.object({ op: z.literal("reopen") }),
      z.object({ op: z.literal("snooze"), until: isoDay }),
      z.object({ op: z.literal("assign"), assigneeId: z.uuid().nullable() }),
      z.object({
        op: z.literal("note"),
        note: z
          .string()
          .trim()
          .max(500, "note_too_long")
          .transform((value) => (value === "" ? null : value)),
      }),
    ]),
  })
  .refine((input) => SUBJECT_PATTERNS[input.kind].test(input.subjectKey), { path: ["subjectKey"], message: "subject_invalid" });

export type DeadlineActionInput = z.infer<typeof deadlineActionSchema>;
