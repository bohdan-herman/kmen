import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { InsurersTable } from "@/features/insurers/components/insurers-table";
import { listInsurers } from "@/features/insurers/server/insurers";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { PermissionMessage } from "@/shared/ui/permission-message";

export async function generateMetadata() {
  const t = await getTranslations("Insurers");
  return { title: `${t("title")} · Kmen` };
}

/** Settings › Insurers (04-screens §11): managers and owners; `?new=1` opens the create dialog (overview step 1). */
export default async function InsurersPage({ params, searchParams }: PageProps<"/app/[orgId]/settings/insurers">) {
  const { orgId } = await params;
  const { new: startNew } = await searchParams;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/insurers`);
  const [result, messages, t] = await Promise.all([listInsurers(getDb(), member), getMessages(), getTranslations("Insurers")]);
  if (!result.ok) {
    return <PermissionMessage title={t("title")} body={t("managersOnly")} />;
  }
  return (
    <NextIntlClientProvider messages={{ Insurers: messages.Insurers, Common: messages.Common }}>
      <InsurersTable orgId={orgId} insurers={result.value} startWithCreate={startNew === "1"} />
    </NextIntlClientProvider>
  );
}
