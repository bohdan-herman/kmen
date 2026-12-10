import { z } from "@/shared/zod";

import { isValidIco } from "@/shared/ico";

/**
 * Clients (US-32, 04-screens §8): minimal personal data — a name, the kind,
 * an IČO for companies, optional e-mail and phone. No birth numbers and no
 * addresses ever (brief §6).
 */

export const CLIENT_KINDS = ["person", "company"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

export const CLIENT_NAME_MAX = 160;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional()
    .transform((value) => value ?? null);

/** The client's own fields, as the policy form's "new client" part and the client form send them. */
export const clientFieldsSchema = z
  .object({
    kind: z.enum(CLIENT_KINDS),
    displayName: z.string().trim().min(1, "required").max(CLIENT_NAME_MAX, "too_long"),
    ico: optionalText(8),
    email: optionalText(254).pipe(z.email("email_invalid").nullable()),
    phone: optionalText(30).pipe(
      z
        .string()
        .regex(/^\+?[0-9 ]{6,20}$/, "phone_invalid")
        .nullable(),
    ),
  })
  .superRefine((client, ctx) => {
    if (client.ico === null) {
      return;
    }
    if (client.kind === "person") {
      ctx.addIssue({ code: "custom", path: ["ico"], message: "ico_person" });
    } else if (!isValidIco(client.ico)) {
      ctx.addIssue({ code: "custom", path: ["ico"], message: "ico_checksum" });
    }
  });

export type ClientFields = z.infer<typeof clientFieldsSchema>;

/** Create or edit a client (managers, or an advisor in their own book; RLS repeats it). */
export const clientInputSchema = z.object({
  advisorId: z.uuid("required"),
  client: clientFieldsSchema,
});

export const updateClientInputSchema = clientInputSchema.extend({
  id: z.uuid(),
  version: z.int().min(1),
});

/** `/clients?q=…`: typo-tolerant search (trigram, 04-screens §8). */
export const clientSearchSchema = z.string().trim().max(100).catch("");

/** Search in comboboxes (the policy form's client picker): at least 2 characters. */
export const clientLookupSchema = z.object({ q: z.string().trim().min(2).max(100) });
