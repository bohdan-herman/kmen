import { redirect } from "next/navigation";

import { requireMembership } from "@/server/auth/context";

/** `/settings` opens the first section the member may see. */
export default async function SettingsIndexPage({ params }: PageProps<"/app/[orgId]/settings">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings`);
  redirect(`/app/${orgId}/settings/${member.role === "owner" ? "members" : "profile"}`);
}
