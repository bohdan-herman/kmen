import "server-only";

import { withUserTx } from "@/server/db/tx";
import { orgsWithExpiredInvitations, ownerContext } from "@/server/jobs/maintenance";
import { forEachOrg, type ScheduledTask } from "@/server/jobs/scheduled";

/**
 * Daily clean-up of invitation links that expired unused (ADR 0011): they can
 * no longer be accepted, and the members page lists only pending ones.
 * Deleted as the organisation's owner, under RLS (`invitations_owner`).
 */
export const expiredInvitationsTask: ScheduledTask = {
  name: "expired_invitations",
  async run({ db, now }) {
    return forEachOrg("expired_invitations", await orgsWithExpiredInvitations(db, now), async (org) => {
      const { count } = await withUserTx(db, ownerContext(org, "expired_invitations"), (tx) =>
        tx.invitation.deleteMany({ where: { orgId: org.org_id, acceptedAt: null, expiresAt: { lt: now } } }),
      );
      return count;
    });
  },
};
