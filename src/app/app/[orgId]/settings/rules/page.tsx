import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { RulesSettings } from "@/features/matching/components/rules-settings";
import { moveRuleAction, setRuleActiveAction } from "@/features/matching/server/actions";
import { listInsurerRules } from "@/features/matching/server/rules";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { PermissionMessage } from "@/shared/ui/permission-message";

export async function generateMetadata() {
  const t = await getTranslations("Rules");
  return { title: `${t("title")} · Kmen` };
}

/** Settings › Rules (04-screens §11, US-23): managers and owners. */
export default async function RulesPage({ params }: PageProps<"/app/[orgId]/settings/rules">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/rules`);
  const [t, messages] = await Promise.all([getTranslations("Rules"), getMessages()]);
  const rules = await listInsurerRules(getDb(), member);
  if (!rules.ok) {
    return <PermissionMessage title={t("title")} body={t("managersOnly")} />;
  }
  return (
    <NextIntlClientProvider messages={{ Rules: messages.Rules, Lines: messages.Lines }}>
      <div className="flex flex-col gap-6">
        <div className="flex max-w-prose flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="text-sm text-fg-muted">{t("lead")}</p>
        </div>
        <RulesSettings orgId={orgId} insurers={rules.value} move={moveRuleAction} setActive={setRuleActiveAction} />
      </div>
    </NextIntlClientProvider>
  );
}
