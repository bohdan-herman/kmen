import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { CreateOrganizationForm } from "@/features/orgs/components/create-organization-form";
import { createOrganizationFormAction } from "@/features/orgs/server/actions";
import { listMyOrganizations } from "@/features/orgs/server/organizations";
import { requireUser } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("NewOrganization");
  return { title: `${t("title")} · Kmen` };
}

export default async function NewOrganizationPage({ searchParams }: PageProps<"/app/new">) {
  const user = await requireUser("/app/new");
  const [{ reason }, organizations, t, messages] = await Promise.all([
    searchParams,
    listMyOrganizations(getDb(), user),
    getTranslations("NewOrganization"),
    getMessages(),
  ]);
  return (
    <NextIntlClientProvider messages={{ Error: messages.Error, Common: messages.Common, NewOrganization: messages.NewOrganization }}>
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="text-md text-fg-muted">{organizations.length === 0 ? t("noOrganizations") : t("lead")}</p>
      <CreateOrganizationForm action={createOrganizationFormAction} initialError={reason === "org-failed" ? "FAILED" : null} />
    </NextIntlClientProvider>
  );
}
