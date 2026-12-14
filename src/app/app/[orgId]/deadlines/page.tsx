import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { DeadlinesScreen } from "@/features/deadlines/components/deadlines-screen";
import { parseDeadlineSearchParams } from "@/features/deadlines/schemas";
import { listDeadlines } from "@/features/deadlines/server/deadlines";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("Deadlines");
  return { title: `${t("title")} · Kmen` };
}

/** Deadlines (04-screens §10, US-50/51): computed per request for the caller's book; filters in the URL; `?show=overdue` (the overview's overdue line) opens the overdue section on phones. */
export default async function DeadlinesPage({ params, searchParams }: PageProps<"/app/[orgId]/deadlines">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/deadlines`);
  const search = await searchParams;
  const filter = parseDeadlineSearchParams(search);
  const [data, messages] = await Promise.all([listDeadlines(getDb(), member, filter), getMessages()]);
  return (
    <NextIntlClientProvider messages={{ Deadlines: messages.Deadlines, Legal: messages.Legal, Book: messages.Book, Common: messages.Common }}>
      <DeadlinesScreen orgId={orgId} data={data} filter={filter} role={member.role} showOverdue={search.show === "overdue"} />
    </NextIntlClientProvider>
  );
}
