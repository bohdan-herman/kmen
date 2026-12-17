import { notFound, redirect } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";

import { LedgerToasts } from "@/features/ledger/components/ledger-toasts";
import { PeriodDetail } from "@/features/ledger/components/period-detail";
import { closePeriodAction, createAdjustmentAction } from "@/features/ledger/server/actions";
import { getPeriodDetail } from "@/features/ledger/server/periods";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("Ledger");
  return { title: `${t("periods.title")} · Kmen` };
}

const ACTIONS = { close: closePeriodAction, createAdjustment: createAdjustmentAction };

/** A period's detail and close (04-screens §9.2, US-40): managers; an unknown id is a 404. */
export default async function PeriodPage({ params, searchParams }: PageProps<"/app/[orgId]/periods/[periodId]">) {
  const [{ orgId, periodId }, query] = await Promise.all([params, searchParams]);
  const member = await requireMembership(orgId, `/app/${orgId}/periods/${periodId}`);
  if (member.role === "advisor") {
    redirect(`/app/${orgId}/payouts`);
  }
  if (!z.uuid().safeParse(periodId).success) {
    notFound();
  }
  const [detail, messages] = await Promise.all([getPeriodDetail(getDb(), member, periodId), getMessages()]);
  if (!detail.ok) {
    if (detail.code === "NOT_FOUND") {
      notFound();
    }
    throw new Error(`period: ${detail.code}`);
  }
  return (
    <NextIntlClientProvider messages={{ Ledger: messages.Ledger, Common: messages.Common }}>
      <PeriodDetail orgId={orgId} detail={detail.value} actions={ACTIONS} openClose={query.close === "1"} />
      <LedgerToasts />
    </NextIntlClientProvider>
  );
}
