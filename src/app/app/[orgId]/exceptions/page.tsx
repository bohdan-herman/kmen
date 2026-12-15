import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { InboxScreen } from "@/features/matching/components/inbox/inbox-screen";
import { inboxQuery } from "@/features/matching/schemas";
import { getInbox } from "@/features/matching/server/inbox";
import {
  assignExceptionsAction,
  confirmSuggestedMatchesAction,
  createRuleFromGroupAction,
  exceptionDetailAction,
  groupPageAction,
  matchLineManuallyAction,
  reopenExceptionsAction,
  resolveExceptionsAction,
  searchPoliciesAction,
  snoozeExceptionsAction,
} from "@/features/matching/server/inbox-actions";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { todayInPrague } from "@/shared/calendar-day";

export async function generateMetadata() {
  const t = await getTranslations("Inbox");
  return { title: `${t("metaTitle")} · Kmen` };
}

const ACTIONS = {
  resolve: resolveExceptionsAction,
  reopen: reopenExceptionsAction,
  assign: assignExceptionsAction,
  snooze: snoozeExceptionsAction,
  confirm: confirmSuggestedMatchesAction,
  manualMatch: matchLineManuallyAction,
  createRule: createRuleFromGroupAction,
  detail: exceptionDetailAction,
  searchPolicies: searchPoliciesAction,
  groupPage: groupPageAction,
};

/**
 * The exceptions inbox (04-screens §6, US-21…24). Filters live in the URL;
 * invalid filters are ignored rather than failing the page. Advisors see
 * their own book and what is assigned to them (RLS).
 */
export default async function ExceptionsPage({ params, searchParams }: PageProps<"/app/[orgId]/exceptions">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/exceptions`);
  const parsed = inboxQuery.safeParse(await searchParams);
  const query = parsed.success ? parsed.data : {};
  const [inbox, messages, t] = await Promise.all([getInbox(getDb(), member, query), getMessages(), getTranslations("Inbox")]);
  if (!inbox.ok) {
    throw new Error(`inbox: ${inbox.code}`);
  }
  return (
    <NextIntlClientProvider messages={{ Inbox: messages.Inbox, Lines: messages.Lines }}>
      <h1 className="sr-only">{t("title")}</h1>
      <InboxScreen orgId={orgId} inbox={inbox.value} query={query} today={todayInPrague()} actions={ACTIONS} />
    </NextIntlClientProvider>
  );
}
