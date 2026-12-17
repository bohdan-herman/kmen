import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PolicyDetail } from "@/features/book/components/policy-detail";
import { getPolicyDetail } from "@/features/book/server/detail";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { buttonClasses, ICON } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Book");
  return { title: `${t("detail.panel")} · Kmen` };
}

/**
 * The policy as a page (⤢ from the side panel, phone cards). A colleague's
 * policy for an advisor, or another tenant's id, is a 404 — the same answer
 * as a policy that does not exist (US-02).
 */
export default async function PolicyPage({ params }: PageProps<"/app/[orgId]/book/[policyId]">) {
  const { orgId, policyId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/book/${policyId}`);
  const [result, t] = await Promise.all([getPolicyDetail(getDb(), member, policyId), getTranslations("Book")]);
  if (!result.ok) {
    notFound();
  }
  // An advisor may read the policy of a deadline assigned to them but not edit it (ADR 0021, QA-06).
  const canEdit = member.role !== "advisor" || result.value.advisorId === member.advisorId;
  return (
    <div className="flex max-w-form flex-col gap-4">
      <Link href={`/app/${orgId}/book`} className={`${buttonClasses("ghost", "sm")} self-start`}>
        <ChevronLeft size={16} {...ICON} />
        {t("detail.back")}
      </Link>
      <PolicyDetail
        orgId={orgId}
        policy={result.value}
        actions={
          canEdit ? (
            <Link href={`/app/${orgId}/book/${policyId}/edit`} className={buttonClasses("secondary", "sm")}>
              {t("detail.edit")}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}
