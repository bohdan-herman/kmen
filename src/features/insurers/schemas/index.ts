import { z } from "@/shared/zod";

/**
 * An insurer the brokerage works with (Settings › Pojišťovny, 04-screens §11).
 * The code is the three capital letters shown instead of a colour (`LIP`);
 * the statement day drives "statement overdue" (US-10, US-50). The database
 * checks the same limits.
 */
export const insurerFieldsSchema = z.object({
  name: z.string().trim().min(2, "name_required").max(120, "name_too_long"),
  shortCode: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{3}$/, "code_invalid")),
  statementDayOfMonth: z.int("day_invalid").min(1, "day_invalid").max(28, "day_invalid"),
  active: z.boolean(),
});

export type InsurerFields = z.infer<typeof insurerFieldsSchema>;

export const updateInsurerSchema = insurerFieldsSchema.extend({ id: z.uuid() });
