import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { PolicyForm } from "@/features/book/components/policy-form";
import { getBookOptions } from "@/features/book/server/detail";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { z } from "@/shared/zod";

const prefillSchema = z.object({ insurer: z.uuid().optional(), number: z.string().trim().min(1).max(60).optional() });

export async function generateMetadata() {
  const t = await getTranslations("Book");
  return { title: `${t("form.titleNew")} · Kmen` };
}

/** New policy (US-31): managers for any advisor, advisors into their own book. */
export default async function NewPolicyPage({ params, searchParams }: PageProps<"/app/[orgId]/book/new">) {
  const { orgId } = await params;
  // From the inbox's "Založit smlouvu" (M9 review M7): the line's insurer and number, if they are well-formed.
  const prefill = prefillSchema.safeParse(await searchParams);
  const member = await requireMembership(orgId, `/app/${orgId}/book/new`);
  const [options, messages, t] = await Promise.all([getBookOptions(getDb(), member), getMessages(), getTranslations("Book")]);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("form.titleNew")}</h1>
      <NextIntlClientProvider messages={{ Book: messages.Book, Legal: messages.Legal, Common: messages.Common }}>
        <PolicyForm orgId={orgId} options={options} ownAdvisorId={member.advisorId} prefill={prefill.success ? prefill.data : undefined} />
      </NextIntlClientProvider>
    </div>
  );
}
