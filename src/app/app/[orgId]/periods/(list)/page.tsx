import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PeriodsList } from "@/features/ledger/components/periods-list";
import { listPeriods, periodIdForMonth } from "@/features/ledger/server/periods";
import { isoMonthSchema } from "@/features/imports/schemas";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("Ledger");
  return { title: `${t("periods.title")} · Kmen` };
}

/**
 * Periods (04-screens §9.1): managers only — advisors go to their own
 * payouts. `?month=` (the inbox's "close the month" link) opens that
 * month's period.
 */
export default async function PeriodsPage({ params, searchParams }: PageProps<"/app/[orgId]/periods">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/periods`);
  if (member.role === "advisor") {
    redirect(`/app/${orgId}/payouts`);
  }
  const month = isoMonthSchema.safeParse((await searchParams).month);
  if (month.success) {
    const periodId = await periodIdForMonth(getDb(), member, month.data);
    if (periodId !== null) {
      redirect(`/app/${orgId}/periods/${periodId}`);
    }
  }
  const [periods, t] = await Promise.all([listPeriods(getDb(), member), getTranslations("Ledger")]);
  if (!periods.ok) {
    throw new Error(`periods: ${periods.code}`);
  }
  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-prose flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("periods.title")}</h1>
        <p className="text-sm text-fg-muted">{t("periods.lead")}</p>
      </div>
      <PeriodsList orgId={orgId} periods={periods.value} />
    </div>
  );
}
