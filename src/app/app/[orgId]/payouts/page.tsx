import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { PayoutsView } from "@/features/ledger/components/payouts-view";
import { payoutsQuery } from "@/features/ledger/schemas";
import { getPayouts } from "@/features/ledger/server/payouts";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("Ledger");
  return { title: `${t("payouts.title")} · Kmen` };
}

/**
 * Payouts (04-screens §9.3, US-41): an advisor's own; a manager's per
 * advisor (`?advisor=`). Another advisor's id or a month without a payout
 * is a 404.
 */
export default async function PayoutsPage({ params, searchParams }: PageProps<"/app/[orgId]/payouts">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/payouts`);
  const query = payoutsQuery.safeParse(await searchParams);
  if (!query.success) {
    notFound();
  }
  const [payouts, messages, t] = await Promise.all([getPayouts(getDb(), member, query.data), getMessages(), getTranslations("Ledger")]);
  if (!payouts.ok) {
    if (payouts.code === "NOT_FOUND") {
      notFound();
    }
    throw new Error(`payouts: ${payouts.code}`);
  }
  return (
    <NextIntlClientProvider messages={{ Ledger: messages.Ledger }}>
      <div className="flex flex-col gap-6">
        <h1 className="text-xl font-semibold">{payouts.value.advisorOptions === null ? t("payouts.title") : t("payouts.titleOf", { name: payouts.value.advisorName })}</h1>
        <PayoutsView orgId={orgId} payouts={payouts.value} monthChosen={query.data.month !== undefined} />
      </div>
    </NextIntlClientProvider>
  );
}
