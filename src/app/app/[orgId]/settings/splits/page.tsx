import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { SplitsSettings } from "@/features/ledger/components/splits-settings";
import { addSplitAction } from "@/features/ledger/server/actions";
import { listSplits } from "@/features/ledger/server/splits";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { isIsoMonth, monthOf } from "@/shared/period";
import { PermissionMessage } from "@/shared/ui/permission-message";

export async function generateMetadata() {
  const t = await getTranslations("Ledger");
  return { title: `${t("splits.title")} · Kmen` };
}

/** Settings › Podíly poradců (roadmap M6.2): managers and owners. */
export default async function SplitsPage({ params }: PageProps<"/app/[orgId]/settings/splits">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/splits`);
  const [t, messages] = await Promise.all([getTranslations("Ledger"), getMessages()]);
  const splits = await listSplits(getDb(), member);
  if (!splits.ok) {
    return <PermissionMessage title={t("splits.title")} body={t("splits.managersOnly")} />;
  }
  const thisMonth = monthOf(new Date());
  const earliest = splits.value.earliestMonth;
  return (
    <NextIntlClientProvider messages={{ Ledger: messages.Ledger }}>
      <div className="flex flex-col gap-6">
        <div className="flex max-w-prose flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("splits.title")}</h1>
          <p className="text-sm text-fg-muted">{t("splits.lead")}</p>
        </div>
        <SplitsSettings orgId={orgId} splits={splits.value} defaultMonth={earliest !== null && isIsoMonth(earliest) && earliest > thisMonth ? earliest : thisMonth} add={addSplitAction} />
      </div>
    </NextIntlClientProvider>
  );
}
