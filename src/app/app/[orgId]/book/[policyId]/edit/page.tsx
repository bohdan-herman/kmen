import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { PolicyForm } from "@/features/book/components/policy-form";
import { getBookOptions, getPolicyDetail } from "@/features/book/server/detail";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("Book");
  return { title: `${t("detail.edit")} · Kmen` };
}

/** Edit a policy (US-31) against the version that was loaded; not visible → 404. */
export default async function EditPolicyPage({ params }: PageProps<"/app/[orgId]/book/[policyId]/edit">) {
  const { orgId, policyId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/book/${policyId}/edit`);
  const db = getDb();
  const [result, options, messages, t] = await Promise.all([getPolicyDetail(db, member, policyId), getBookOptions(db, member), getMessages(), getTranslations("Book")]);
  if (!result.ok) {
    notFound();
  }
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("form.titleEdit", { number: result.value.policyNumber })}</h1>
      <NextIntlClientProvider messages={{ Book: messages.Book, Legal: messages.Legal, Common: messages.Common }}>
        <PolicyForm orgId={orgId} options={options} policy={result.value} ownAdvisorId={member.advisorId} />
      </NextIntlClientProvider>
    </div>
  );
}
