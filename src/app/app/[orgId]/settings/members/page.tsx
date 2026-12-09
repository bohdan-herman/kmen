import { getLocale, getTranslations } from "next-intl/server";

import { InviteDialog } from "@/features/orgs/components/invite-dialog";
import { RemoveMember, RevokeInvitation, RoleMenu } from "@/features/orgs/components/member-actions";
import { ResetLinkDialog } from "@/features/orgs/components/reset-link-dialog";
import { SectionStatus } from "@/features/orgs/components/section-status";
import {
  createInvitationAction,
  issuePasswordResetLinkAction,
  removeMemberAction,
  revokeInvitationAction,
  updateMemberRoleAction,
} from "@/features/orgs/server/actions";
import { listPendingInvitations } from "@/features/orgs/server/invitations";
import { listMembers, type MemberDto } from "@/features/orgs/server/members";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { resolveLocale } from "@/i18n/locale";
import { Avatar } from "@/shared/ui/avatar";
import { formatDate } from "@/shared/format";
import { PermissionMessage } from "@/shared/ui/permission-message";

export async function generateMetadata() {
  const t = await getTranslations("Members");
  return { title: `${t("title")} · Kmen` };
}

const ROLE_ORDER = { owner: 0, manager: 1, advisor: 2 } as const;

/** You first, then by role and name (M1 review n8). */
function byYouRoleName(a: MemberDto, b: MemberDto): number {
  return Number(b.isYou) - Number(a.isYou) || ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.displayName.localeCompare(b.displayName, "cs");
}

/** Settings › Members (04-screens §11, §11.1; US-02): owner only. */
export default async function MembersPage({ params }: PageProps<"/app/[orgId]/settings/members">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/members`);
  const [t, ts, locale] = await Promise.all([getTranslations("Members"), getTranslations("Settings"), getLocale()]);
  const db = getDb();
  const [members, invitations] = await Promise.all([listMembers(db, member), listPendingInvitations(db, member)]);
  if (!members.ok || !invitations.ok) {
    return <PermissionMessage title={t("title")} body={ts("ownerOnly")} />;
  }
  const locked = member.orgKind === "demo";
  const uiLocale = resolveLocale(locale);
  const rows = members.value.members.toSorted(byYouRoleName);
  const advisorOf = (row: MemberDto) => (row.isHouseAdvisor ? t("houseBook") : row.advisorName);

  const roleControl = (row: MemberDto) =>
    row.isYou ? (
      <span className="text-sm text-fg">{t(`roleNames.${row.role}`)}</span>
    ) : (
      <RoleMenu
        orgId={orgId}
        membershipId={row.membershipId}
        name={row.displayName}
        role={row.role}
        hasAdvisorIdentity={row.advisorName !== null}
        isDisabled={locked}
        updateRole={updateMemberRoleAction}
      />
    );
  // Every other member: a password reset link (no e-mails in the MVP) and removal.
  const rowActions = (row: MemberDto) =>
    row.isYou ? null : (
      <span className="flex flex-wrap items-center gap-1 md:justify-end">
        <ResetLinkDialog
          orgId={orgId}
          membershipId={row.membershipId}
          name={row.displayName}
          isDisabled={locked}
          issue={issuePasswordResetLinkAction}
        />
        <RemoveMember orgId={orgId} membershipId={row.membershipId} name={row.displayName} isDisabled={locked} remove={removeMemberAction} />
      </span>
    );
  const nameCell = (row: MemberDto) => (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={row.displayName} size="lg" />
      <span className="flex min-w-0 flex-col">
        <span className="text-base text-fg">
          {row.displayName}
          {row.isYou ? <span className="text-fg-subtle"> ({t("you")})</span> : null}
        </span>
        <span className="text-sm break-all text-fg-muted">{row.email}</span>
      </span>
    </span>
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="text-sm text-fg-muted">{t("lead")}</p>
        </div>
        <InviteDialog orgId={orgId} advisors={members.value.unlinkedAdvisors} isDisabled={locked} create={createInvitationAction} />
      </div>
      {locked ? <p className="text-sm text-fg-muted">{t("demoLocked")}</p> : null}

      <section aria-labelledby="members-title" className="flex flex-col gap-2">
        <h2 id="members-title" className="sr-only">
          {t("title")}
        </h2>
        <SectionStatus>
          {/* Tablet and desktop: a table that scrolls inside itself if it must; phones: one card per member. */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line-strong text-left text-xs text-fg-subtle">
                  <th scope="col" className="py-2 pr-4 font-medium">
                    {t("colMember")}
                  </th>
                  <th scope="col" className="w-40 py-2 pr-4 font-medium">
                    {t("colRole")}
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    {t("colAdvisor")}
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    <span className="sr-only">{t("colActions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.membershipId} className="border-b border-line align-top">
                    <td className="py-2 pr-4">{nameCell(row)}</td>
                    <td className="py-2 pr-4">{roleControl(row)}</td>
                    <td className="py-2 pr-4 text-fg-muted">{advisorOf(row) ?? t("noAdvisor")}</td>
                    <td className="py-2 text-right">{rowActions(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col md:hidden">
            {rows.map((row) => (
              <li key={row.membershipId} className="flex flex-col gap-2 border-b border-line py-3">
                {nameCell(row)}
                {advisorOf(row) === null ? null : (
                  <span className="text-sm text-fg-muted">{t("advisorLine", { name: advisorOf(row) ?? "" })}</span>
                )}
                <div className="flex flex-col items-start gap-2">
                  {roleControl(row)}
                  {rowActions(row)}
                </div>
              </li>
            ))}
          </ul>
        </SectionStatus>
      </section>

      <section aria-labelledby="pending-title" className="flex flex-col gap-2">
        <h2 id="pending-title" className="text-lg font-semibold">
          {t("pendingTitle")}
        </h2>
        <SectionStatus>
          {invitations.value.length === 0 ? (
            <p className="text-sm text-fg-muted">{t("pendingEmpty")}</p>
          ) : (
            <ul className="flex flex-col">
              {invitations.value.map((invitation) => {
                const role = t(`roleNames.${invitation.role}`);
                const label = invitation.label ?? invitation.advisorName ?? t("pendingUnlabelled", { role });
                return (
                  <li key={invitation.id} className="flex flex-col gap-1 border-b border-line py-2 md:flex-row md:items-center md:gap-4">
                    <span className="min-w-0 flex-1 text-base text-fg">{label}</span>
                    <span className="text-sm text-fg-muted md:w-40">{role}</span>
                    <span className="text-sm text-fg-muted md:flex-1">
                      {t("pendingDates", {
                        created: formatDate(invitation.createdAt, uiLocale),
                        expires: formatDate(invitation.expiresAt, uiLocale),
                      })}
                    </span>
                    <span className="md:w-28 md:text-right">
                      <RevokeInvitation orgId={orgId} invitationId={invitation.id} label={label} isDisabled={locked} revoke={revokeInvitationAction} />
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionStatus>
      </section>
    </div>
  );
}
