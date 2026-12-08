import { getFormatter, getTranslations } from "next-intl/server";

import { InviteDialog } from "@/features/orgs/components/invite-dialog";
import { RemoveMember, RevokeInvitation, RoleSelect } from "@/features/orgs/components/member-actions";
import {
  createInvitationAction,
  removeMemberAction,
  revokeInvitationAction,
  updateMemberRoleAction,
} from "@/features/orgs/server/actions";
import { listPendingInvitations } from "@/features/orgs/server/invitations";
import { listMembers } from "@/features/orgs/server/members";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { Avatar } from "@/shared/ui/avatar";
import { PermissionMessage } from "@/shared/ui/permission-message";

export async function generateMetadata() {
  const t = await getTranslations("Members");
  return { title: `${t("title")} · Kmen` };
}

/** Settings › Members (04-screens §11, US-02): owner only. */
export default async function MembersPage({ params }: PageProps<"/app/[orgId]/settings/members">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/members`);
  const [t, ts, format] = await Promise.all([getTranslations("Members"), getTranslations("Settings"), getFormatter()]);
  if (member.role !== "owner") {
    return <PermissionMessage title={t("title")} body={ts("ownerOnly")} />;
  }
  const db = getDb();
  const [members, invitations] = await Promise.all([listMembers(db, member), listPendingInvitations(db, member)]);
  if (!members.ok || !invitations.ok) {
    throw new Error("members page: owner check passed but the data layer refused");
  }
  const locked = member.orgKind === "demo";
  const date = (value: Date) => format.dateTime(value, { day: "numeric", month: "numeric", year: "numeric" });

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="text-sm text-fg-muted">{t("lead", { org: member.orgName })}</p>
        </div>
        <InviteDialog
          orgId={orgId}
          orgName={member.orgName}
          advisors={members.value.unlinkedAdvisors}
          isDisabled={locked}
          create={createInvitationAction}
        />
      </div>
      {locked ? <p className="text-sm text-fg-muted">{t("demoLocked")}</p> : null}

      <section aria-labelledby="members-title" className="flex flex-col gap-2">
        <h2 id="members-title" className="sr-only">
          {t("title")}
        </h2>
        {/* Desktop and tablet: a table; phones: one card per member (03 §9.5). */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line-strong text-left text-xs text-fg-subtle">
                <th scope="col" className="py-2 pr-4 font-medium">
                  {t("colName")}
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  {t("colEmail")}
                </th>
                <th scope="col" className="w-40 py-2 pr-4 font-medium">
                  {t("colRole")}
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  {t("colAdvisor")}
                </th>
                <th scope="col" className="py-2 font-medium">
                  <span className="sr-only">{t("remove")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.value.members.map((row) => (
                <tr key={row.membershipId} className="border-b border-line align-middle">
                  <td className="py-2 pr-4">
                    <span className="flex items-center gap-2">
                      <Avatar name={row.displayName} size="lg" />
                      <span className="text-base text-fg">
                        {row.displayName}
                        {row.isYou ? <span className="text-fg-subtle"> ({t("you")})</span> : null}
                      </span>
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-fg-muted">{row.email}</td>
                  <td className="py-2 pr-4">
                    {row.isYou ? (
                      <span className="text-base text-fg">{t(`roleNames.${row.role}`)}</span>
                    ) : (
                      <RoleSelect
                        orgId={orgId}
                        membershipId={row.membershipId}
                        name={row.displayName}
                        role={row.role}
                        hasAdvisorIdentity={row.advisorName !== null}
                        isDisabled={locked}
                        updateRole={updateMemberRoleAction}
                      />
                    )}
                  </td>
                  <td className="py-2 pr-4 text-fg-muted">{row.isHouseAdvisor ? t("houseBook") : (row.advisorName ?? t("noAdvisor"))}</td>
                  <td className="py-2 text-right">
                    {row.isYou ? null : (
                      <RemoveMember
                        orgId={orgId}
                        orgName={member.orgName}
                        membershipId={row.membershipId}
                        name={row.displayName}
                        isDisabled={locked}
                        remove={removeMemberAction}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="flex flex-col md:hidden">
          {members.value.members.map((row) => (
            <li key={row.membershipId} className="flex flex-col gap-2 border-b border-line py-3">
              <span className="flex items-center gap-2">
                <Avatar name={row.displayName} size="lg" />
                <span className="flex min-w-0 flex-col">
                  <span className="text-md text-fg">
                    {row.displayName}
                    {row.isYou ? <span className="text-fg-subtle"> ({t("you")})</span> : null}
                  </span>
                  <span className="truncate text-sm text-fg-muted">{row.email}</span>
                </span>
              </span>
              {row.isYou ? (
                <span className="text-sm text-fg-muted">{t(`roleNames.${row.role}`)}</span>
              ) : (
                <div className="flex items-start gap-2">
                  <div className="flex-1">
                    <RoleSelect
                      orgId={orgId}
                      membershipId={row.membershipId}
                      name={row.displayName}
                      role={row.role}
                      hasAdvisorIdentity={row.advisorName !== null}
                      isDisabled={locked}
                      updateRole={updateMemberRoleAction}
                    />
                  </div>
                  <RemoveMember
                    orgId={orgId}
                    orgName={member.orgName}
                    membershipId={row.membershipId}
                    name={row.displayName}
                    isDisabled={locked}
                    remove={removeMemberAction}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="pending-title" className="flex max-w-form flex-col gap-2">
        <h2 id="pending-title" className="text-lg font-semibold">
          {t("pendingTitle")}
        </h2>
        {invitations.value.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("pendingEmpty")}</p>
        ) : (
          <ul className="flex flex-col">
            {invitations.value.map((invitation) => (
              <li key={invitation.id} className="flex items-center justify-between gap-4 border-b border-line py-2">
                <span className="text-base text-fg">
                  {invitation.advisorName === null ? t(`roleNames.${invitation.role}`) : `${t(`roleNames.${invitation.role}`)} — ${invitation.advisorName}`}
                  <span className="block text-sm text-fg-muted">
                    {t("pendingRow", { role: t(`roleNames.${invitation.role}`), date: date(invitation.expiresAt) })}
                  </span>
                </span>
                <RevokeInvitation orgId={orgId} invitationId={invitation.id} isDisabled={locked} revoke={revokeInvitationAction} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
