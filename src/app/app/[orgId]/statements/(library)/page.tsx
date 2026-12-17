import { Building2, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { getSandboxCopy } from "@/features/demo/components/sandbox-copy";
import { SandboxForm } from "@/features/demo/components/sandbox-form";
import { LibraryGrid } from "@/features/statements/components/library-grid";
import { libraryMonthSchema } from "@/features/statements/schemas";
import { discardStatementAction } from "@/features/statements/server/actions";
import { listStatementLibrary } from "@/features/statements/server/library";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { formatMonth } from "@/shared/format";
import { addMonths, defaultStatementMonth, type IsoMonth } from "@/shared/period";
import { PermissionMessage } from "@/shared/ui/permission-message";
import { buttonClasses, ICON } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Statements");
  return { title: `${t("title")} · Kmen` };
}

/** Statements library (04-screens §3, US-10): managers and owners only. */
export default async function StatementsPage({ params, searchParams }: PageProps<"/app/[orgId]/statements">) {
  const { orgId } = await params;
  const { month: rawMonth } = await searchParams;
  const member = await requireMembership(orgId, `/app/${orgId}/statements`);
  const [t, locale, messages] = await Promise.all([getTranslations("Statements"), getLocale(), getMessages()]);
  if (member.role === "advisor") {
    return <PermissionMessage title={t("title")} body={t("managersOnly")} />;
  }
  const now = new Date();
  const parsedMonth = libraryMonthSchema.safeParse(rawMonth);
  const month = (parsedMonth.success ? parsedMonth.data : defaultStatementMonth(now)) as IsoMonth;
  const library = await listStatementLibrary(getDb(), member, month);
  if (!library.ok) {
    return <PermissionMessage title={t("title")} body={t("managersOnly")} />;
  }
  const base = `/app/${orgId}/statements`;
  const waiting = library.value.files.filter((file) => file.month === month && file.status === "stored" && file.latestImport === null).length;
  const importHref = `${base}/import?month=${month}`;
  const noInsurers = library.value.insurers.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="text-sm text-fg-muted">{t("lead")}</p>
        </div>
        {noInsurers ? null : (
          <div className="flex flex-wrap gap-2">
            <Link href={importHref} className={buttonClasses(waiting > 0 ? "secondary" : "primary")}>
              {t("upload")}
            </Link>
            {waiting > 0 ? (
              <Link href={`${importHref}&waiting=1`} className={buttonClasses("primary")}>
                {t("importCount", { count: waiting })}
              </Link>
            ) : null}
          </div>
        )}
      </div>

      {noInsurers ? (
        // 03 §20 empty state, no card (M9 review M14): the real setup and the sample side by side.
        <section className="flex max-w-prose flex-col items-start gap-3 py-8">
          <Building2 size={20} {...ICON} className="text-fg-subtle" />
          <h2 className="text-md font-semibold">{t("noInsurersTitle")}</h2>
          <p className="text-sm text-fg-muted">{t("noInsurersBody")}</p>
          <SandboxForm
            copy={await getSandboxCopy()}
            tone="secondary"
            lead={
              <Link href={`/app/${orgId}/settings/insurers?new=1`} className={buttonClasses("primary")}>
                {t("addInsurer")}
              </Link>
            }
          />
        </section>
      ) : (
        <section aria-label={t("title")} className="flex flex-col gap-3">
          <nav aria-label={t("monthSwitch")} className="hidden items-center gap-2 text-sm md:flex">
            <Link href={`${base}?month=${addMonths(month, -1)}`} className={buttonClasses("ghost", "sm")}>
              <ChevronLeft size={16} {...ICON} />
              {t("previousMonths")}
            </Link>
            <span className="text-fg-muted">{formatMonth(month, locale)}</span>
            <Link href={`${base}?month=${addMonths(month, 1)}`} className={buttonClasses("ghost", "sm")}>
              {t("nextMonths")}
              <ChevronRight size={16} {...ICON} />
            </Link>
          </nav>
          <NextIntlClientProvider messages={{ Statements: messages.Statements, Common: messages.Common }}>
            <LibraryGrid orgId={orgId} library={library.value} nowIso={now.toISOString()} discard={discardStatementAction} />
          </NextIntlClientProvider>
        </section>
      )}
    </div>
  );
}
