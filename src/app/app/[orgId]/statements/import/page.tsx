import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { ImportWorkbench } from "@/features/imports/components/import-workbench";
import { saveMappingTemplateAction } from "@/features/imports/server/actions";
import { getImportContext } from "@/features/imports/server/context";
import { libraryMonthSchema } from "@/features/statements/schemas";
import { aiMappingEnabled } from "@/server/ai/env";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { formatMonth } from "@/shared/format";
import { defaultStatementMonth, type IsoMonth } from "@/shared/period";
import { PermissionMessage } from "@/shared/ui/permission-message";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Statements");
  return { title: `${t("importWaiting")} · Kmen` };
}

/** Import statements (04-screens §4, US-11, US-12): managers and owners only. */
export default async function ImportPage({ params, searchParams }: PageProps<"/app/[orgId]/statements/import">) {
  const { orgId } = await params;
  const query = await searchParams;
  const member = await requireMembership(orgId, `/app/${orgId}/statements/import`);
  const [t, ti, locale, messages] = await Promise.all([getTranslations("Statements"), getTranslations("Import"), getLocale(), getMessages()]);
  if (member.role === "advisor") {
    return <PermissionMessage title={t("title")} body={t("managersOnly")} />;
  }
  const parsedMonth = libraryMonthSchema.safeParse(query.month);
  const month = (parsedMonth.success ? parsedMonth.data : defaultStatementMonth(new Date())) as IsoMonth;
  const context = await getImportContext(getDb(), member, month);
  if (!context.ok) {
    return <PermissionMessage title={t("title")} body={t("managersOnly")} />;
  }
  const monthLabel = formatMonth(month, locale);
  const libraryHref = `/app/${orgId}/statements?month=${month}`;
  if (context.value.monthClosed || context.value.insurers.length === 0) {
    return (
      <section className="flex max-w-prose flex-col gap-3">
        <h1 className="text-xl font-semibold">{ti("title", { month: monthLabel })}</h1>
        <p className="text-md text-fg-muted">{context.value.monthClosed ? ti("monthClosed", { month: monthLabel }) : ti("noInsurers")}</p>
        <Link href={libraryHref} className={`${buttonClasses("secondary")} self-start`}>
          {ti("cancel")}
        </Link>
      </section>
    );
  }
  return (
    <NextIntlClientProvider messages={{ Import: messages.Import, Common: messages.Common }}>
      <ImportWorkbench
        orgId={orgId}
        month={month}
        monthLabel={monthLabel}
        libraryHref={libraryHref}
        importsHref={`/app/${orgId}/statements/imports`}
        insurers={context.value.insurers}
        templates={context.value.templates}
        waiting={query.waiting === "1" ? context.value.waiting : []}
        saveTemplate={saveMappingTemplateAction}
        aiSuggestions={aiMappingEnabled()}
      />
    </NextIntlClientProvider>
  );
}
