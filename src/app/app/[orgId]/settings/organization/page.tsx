import { getTranslations } from "next-intl/server";

import { DeleteOrganization } from "@/features/orgs/components/delete-organization";
import { deleteOrganizationFormAction } from "@/features/orgs/server/actions";
import { requireMembership } from "@/server/auth/context";
import { PermissionMessage } from "@/shared/ui/permission-message";

export async function generateMetadata() {
  const t = await getTranslations("OrgSettings");
  return { title: `${t("title")} · Kmen` };
}

/** Settings › Organisation (04-screens §11): owner only; the danger zone is hidden in the demo. */
export default async function OrganizationSettingsPage({ params }: PageProps<"/app/[orgId]/settings/organization">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/organization`);
  const [t, ts] = await Promise.all([getTranslations("OrgSettings"), getTranslations("Settings")]);
  if (member.role !== "owner") {
    return <PermissionMessage title={t("title")} body={ts("ownerOnly")} />;
  }
  return (
    <div className="flex max-w-form flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-fg-muted">
          {t("name")}: {member.orgName}
        </p>
      </div>
      {member.orgKind === "demo" ? (
        <p className="text-sm text-fg-muted">{t("demoLocked")}</p>
      ) : (
        <section aria-labelledby="danger-title" className="flex flex-col gap-2 border-t border-line pt-6">
          <h2 id="danger-title" className="text-lg font-semibold">
            {t("dangerZone")}
          </h2>
          <p className="text-base text-fg-muted">{t("deleteBody", { org: member.orgName })}</p>
          <DeleteOrganization orgId={orgId} orgName={member.orgName} action={deleteOrganizationFormAction} />
        </section>
      )}
    </div>
  );
}
