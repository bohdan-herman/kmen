import { z } from "@/shared/zod";

/** Organisation names: 2–120 characters after trimming (checked again by the database). */
export const orgNameSchema = z.string().trim().min(2).max(120);

export const createOrganizationInput = z.object({ name: orgNameSchema });

export const INVITABLE_ROLES = ["manager", "advisor"] as const;
export const MEMBER_ROLES = ["owner", "manager", "advisor"] as const;

/** "Pro koho": an optional owner-only note; blank means none (checked again by the database). */
export const INVITATION_LABEL_MAX = 80;
const invitationLabel = z
  .string()
  .trim()
  .max(INVITATION_LABEL_MAX)
  .transform((label) => (label === "" ? undefined : label))
  .optional();

/**
 * An invitation for a manager, or for an advisor bound to a commission
 * identity: an existing one without a login, or a new one created with the
 * invitation (architecture §9.2).
 */
export const createInvitationInput = z
  .object({
    role: z.enum(INVITABLE_ROLES),
    advisorId: z.uuid().optional(),
    newAdvisorName: z.string().trim().min(1).max(120).optional(),
    label: invitationLabel,
  })
  .superRefine((input, ctx) => {
    const identities = [input.advisorId, input.newAdvisorName].filter((value) => value !== undefined).length;
    if (input.role === "advisor" && identities !== 1) {
      ctx.addIssue({ code: "custom", path: ["advisorId"], message: "advisor_required" });
    }
    if (input.role === "manager" && identities !== 0) {
      ctx.addIssue({ code: "custom", path: ["advisorId"], message: "advisor_not_allowed" });
    }
  });

export type CreateInvitationInput = z.infer<typeof createInvitationInput>;

/** The single-use token from an invitation link: 32 random bytes, base64url. */
export const invitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const updateMemberRoleInput = z.object({ membershipId: z.uuid(), role: z.enum(MEMBER_ROLES) });
export const membershipIdInput = z.object({ membershipId: z.uuid() });
export const invitationIdInput = z.object({ invitationId: z.uuid() });
export const deleteOrganizationInput = z.object({ confirmName: z.string().max(200) });
