import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AdvisorOverview } from "@/features/overview/components/advisor-overview";
import { FirstRun } from "@/features/overview/components/first-run";
import { ManagerOverview } from "@/features/overview/components/manager-overview";
import { OverviewSkeleton } from "@/features/overview/components/overview-skeleton";
import { advisorOverview, managerOverview } from "@/features/overview/server/overview";
import { type MemberContext, requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";

export async function generateMetadata() {
  const t = await getTranslations("Overview");
  return { title: `${t("title")} · Kmen` };
}

/** Overview (04-screens §2): the manager or advisor variant, or the first run of an empty brokerage. */
export default async function OverviewPage({ params }: PageProps<"/app/[orgId]">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}`);
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <Overview member={member} />
    </Suspense>
  );
}

async function Overview({ member }: { member: MemberContext }) {
  const db = getDb();
  if (member.role === "advisor") {
    return <AdvisorOverview orgId={member.orgId} orgName={member.orgName} data={await advisorOverview(db, member)} />;
  }
  const data = await managerOverview(db, member);
  if (data.figures?.insurers === 0 && data.seed === null) {
    const demoEnabled = getServerEnv().DEMO_ACCOUNT_PASSWORD !== undefined;
    return <FirstRun orgId={member.orgId} orgName={member.orgName} isOwner={member.role === "owner"} demoEnabled={demoEnabled} />;
  }
  return <ManagerOverview orgId={member.orgId} data={data} />;
}
