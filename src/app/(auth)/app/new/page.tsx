import { getTranslations } from "next-intl/server";

import { CreateOrganizationForm } from "@/features/orgs/components/create-organization-form";
import { createOrganizationFormAction } from "@/features/orgs/server/actions";
import { createOrganizationCopy } from "@/features/orgs/server/copy";
import { listMyOrganizations } from "@/features/orgs/server/organizations";
import { requestIntl } from "@/i18n/intl";
import { requireUser } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("NewOrganization");
  return { title: `${t("title")} · Kmen` };
}

export default async function NewOrganizationPage({ searchParams }: PageProps<"/app/new">) {
  const user = await requireUser("/app/new");
  const [{ reason, from }, organizations, t, intl] = await Promise.all([
    searchParams,
    listMyOrganizations(getDb(), user),
    getTranslations("NewOrganization"),
    requestIntl(),
  ]);
  // Back to the organisation the switcher was opened in, else the first one; none for a user without organisations.
  const back = organizations.find((org) => org.id === from)?.id ?? organizations[0]?.id;
  return (
    <div className="flex max-w-dialog-sm flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="text-md text-fg-muted">{organizations.length === 0 ? t("noOrganizations") : t("lead")}</p>
      <CreateOrganizationForm
        copy={createOrganizationCopy(intl)}
        action={createOrganizationFormAction}
        initialError={reason === "org-failed" ? "FAILED" : null}
      />
      {back === undefined ? null : (
        <p>
          <a href={`/app/${back}`} className={buttonClasses("link")}>
            {t("cancel")}
          </a>
        </p>
      )}
    </div>
  );
}
