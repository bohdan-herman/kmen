import "server-only";

import type { Db } from "@/server/db/create";
import { withUserTx } from "@/server/db/tx";
import { type OwnedOrg, orgsWithExpiredInvitations, ownerContext } from "@/server/jobs/maintenance";
import { forEachOrg, type ScheduledTask } from "@/server/jobs/scheduled";

/**
 * Daily clean-up of invitation links that expired unused (ADR 0011): they can
 * no longer be accepted, and the members page lists only pending ones.
 * Deleted as the organisation's owner, under RLS (`invitations_owner`).
 */
export async function deleteExpiredInvitations(db: Db, org: OwnedOrg, now: Date): Promise<number> {
  const { count } = await withUserTx(db, ownerContext(org, "expired_invitations"), (tx) =>
    tx.invitation.deleteMany({ where: { orgId: org.org_id, acceptedAt: null, expiresAt: { lt: now } } }),
  );
  return count;
}

export const expiredInvitationsTask: ScheduledTask = {
  name: "expired_invitations",
  async run({ db, now }) {
    return forEachOrg("expired_invitations", await orgsWithExpiredInvitations(db, now), (org) => deleteExpiredInvitations(db, org, now));
  },
};
