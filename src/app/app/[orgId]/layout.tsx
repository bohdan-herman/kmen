import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";

import { setLocaleAction, signOutAction } from "@/features/account/server/actions";
import { AppShell } from "@/features/orgs/components/app-shell";
import { loadShell } from "@/features/orgs/server/organizations";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

/**
 * Every tenant page: the session and the membership are verified here and
 * again by every action and query (the proxy only redirects; T-AZ-01).
 * A foreign or unknown organisation is a 404, never a 403.
 */
export default async function OrganizationLayout({ children, params }: LayoutProps<"/app/[orgId]">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}`);
  const [shell, messages] = await Promise.all([loadShell(getDb(), member), getMessages()]);
  return (
    <NextIntlClientProvider
      messages={{ Error: messages.Error, Common: messages.Common, Shell: messages.Shell, Members: messages.Members, Profile: messages.Profile, OrgSettings: messages.OrgSettings, Auth: messages.Auth }}
    >
      <AppShell member={member} shell={shell} signOut={signOutAction} setLocale={setLocaleAction}>
        {children}
      </AppShell>
    </NextIntlClientProvider>
  );
}
