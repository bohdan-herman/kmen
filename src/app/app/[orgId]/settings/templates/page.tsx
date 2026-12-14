import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { TemplatesSettings } from "@/features/imports/components/templates-settings";
import { deleteMappingTemplateAction } from "@/features/imports/server/actions";
import { listMappingTemplates } from "@/features/imports/server/templates";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { PermissionMessage } from "@/shared/ui/permission-message";

export async function generateMetadata() {
  const t = await getTranslations("Templates");
  return { title: `${t("title")} · Kmen` };
}

/** Settings › Templates (04-screens §11, QA-51): managers and owners. */
export default async function TemplatesPage({ params }: PageProps<"/app/[orgId]/settings/templates">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/templates`);
  const [result, messages, t] = await Promise.all([listMappingTemplates(getDb(), member), getMessages(), getTranslations("Templates")]);
  if (!result.ok) {
    return <PermissionMessage title={t("title")} body={t("managersOnly")} />;
  }
  return (
    <NextIntlClientProvider messages={{ Templates: messages.Templates, Common: messages.Common }}>
      <TemplatesSettings orgId={orgId} insurers={result.value} remove={deleteMappingTemplateAction} />
    </NextIntlClientProvider>
  );
}
