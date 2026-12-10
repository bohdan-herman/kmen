import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { ClientsScreen } from "@/features/clients/components/clients-screen";
import { clientSearchSchema } from "@/features/clients/schemas";
import { clientAdvisorOptions, listClients } from "@/features/clients/server/clients";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";

export async function generateMetadata() {
  const t = await getTranslations("Clients");
  return { title: `${t("title")} · Kmen` };
}

/** Clients (04-screens §8, US-32): the search lives in the URL; a failed list is a recoverable error. */
export default async function ClientsPage({ params, searchParams }: PageProps<"/app/[orgId]/clients">) {
  const { orgId } = await params;
  const { q: rawQ } = await searchParams;
  const member = await requireMembership(orgId, `/app/${orgId}/clients`);
  const q = clientSearchSchema.parse(rawQ);
  const db = getDb();
  const [list, advisors, messages] = await Promise.all([
    listClients(db, member, q, null, getServerEnv().BETTER_AUTH_SECRET).catch(() => null),
    clientAdvisorOptions(db, member),
    getMessages(),
  ]);
  return (
    <NextIntlClientProvider messages={{ Clients: messages.Clients, Common: messages.Common }}>
      <ClientsScreen orgId={orgId} q={q} initial={list?.ok === true ? list.value : null} advisors={advisors} />
    </NextIntlClientProvider>
  );
}
