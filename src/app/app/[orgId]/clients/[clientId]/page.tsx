import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { PRODUCT_LINES } from "@/features/book/schemas";
import { ClientDetail } from "@/features/clients/components/client-detail";
import { clientAdvisorOptions, getClientDetail } from "@/features/clients/server/clients";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("Clients");
  return { title: `${t("title")} · Kmen` };
}

/** One client and their policies; a client outside the caller's book or org is a 404. */
export default async function ClientPage({ params }: PageProps<"/app/[orgId]/clients/[clientId]">) {
  const { orgId, clientId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/clients/${clientId}`);
  const db = getDb();
  const [result, advisors, messages, tBook] = await Promise.all([getClientDetail(db, member, clientId), clientAdvisorOptions(db, member), getMessages(), getTranslations("Book")]);
  if (!result.ok) {
    notFound();
  }
  const productLabels = Object.fromEntries(PRODUCT_LINES.map((product) => [product, tBook(`products.${product}`)]));
  return (
    <NextIntlClientProvider messages={{ Clients: messages.Clients, Common: messages.Common }}>
      <ClientDetail orgId={orgId} client={result.value} advisors={advisors} productLabels={productLabels} />
    </NextIntlClientProvider>
  );
}
