import { z } from "@/shared/zod";

/** Discard a statement file uploaded by mistake (its import and lines go with it). */
export const discardStatementInput = z.strictObject({
  orgId: z.uuid(),
  fileId: z.uuid(),
});

/** `/app/{orgId}/statements?month=2026-11`: the last month shown in the library grid. */
export const libraryMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
