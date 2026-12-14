import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";

import { ExplanationPanel, ImportHeader, LinesTable } from "@/features/matching/components/import-summary";
import { RefreshWhileMatching } from "@/features/matching/components/refresh-while-matching";
import { getImportView, importViewQuery } from "@/features/matching/server/import-view";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { PermissionMessage } from "@/shared/ui/permission-message";
import { buttonClasses, ICON } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Lines");
  return { title: `${t("metaTitle")} · Kmen` };
}

/** Import summary and its lines (04-screens §5, US-20): managers and owners only. */
export default async function ImportSummaryPage({ params, searchParams }: PageProps<"/app/[orgId]/statements/imports/[importId]">) {
  const { orgId, importId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/statements/imports/${importId}`);
  const t = await getTranslations("Lines");
  if (member.role === "advisor") {
    return <PermissionMessage title={t("metaTitle")} body={t("managersOnly")} />;
  }
  if (!z.uuid().safeParse(importId).success) {
    notFound();
  }
  const query = importViewQuery.safeParse(await searchParams);
  const view = await getImportView(getDb(), member, importId, query.success ? query.data : {});
  if (!view.ok) {
    notFound();
  }
  const { facts, lines, nextAfter, selected } = view.value;
  const base = `/app/${orgId}/statements/imports/${importId}`;
  const after = query.success ? query.data.after : undefined;
  const pageQuery = after === undefined ? "" : `after=${after}`;
  const withQuery = (extra: string) => {
    const parts = [pageQuery, extra].filter((part) => part !== "");
    return parts.length === 0 ? base : `${base}?${parts.join("&")}`;
  };
  const matching = facts.status === "matching" || facts.status === "received";

  return (
    <div className="flex flex-col gap-6">
      {matching ? <RefreshWhileMatching /> : null}
      <Link href={`/app/${orgId}/statements?month=${facts.month}`} className={`${buttonClasses("ghost", "sm")} self-start`}>
        <ChevronLeft size={16} {...ICON} />
        {t("back")}
      </Link>
      <ImportHeader
        facts={facts}
        downloadHref={facts.fileStored ? `/api/files/${facts.fileId}?orgId=${orgId}` : null}
        inboxHref={matching ? null : `/app/${orgId}/exceptions?period=${facts.month}&insurer=${facts.insurerId}`}
      />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <section aria-label={t("tableCaption")} className="flex min-w-0 flex-1 flex-col gap-3">
          <LinesTable lines={lines} lineHref={(lineId) => withQuery(`line=${lineId}`)} selectedId={selected?.lineId ?? null} matching={matching} />
          <nav aria-label={t("pages")} className="flex gap-2">
            {after === undefined ? null : (
              <Link href={base} className={buttonClasses("secondary", "sm")}>
                {t("firstPage")}
              </Link>
            )}
            {nextAfter === null ? null : (
              <Link href={`${base}?after=${nextAfter}`} className={buttonClasses("secondary", "sm")}>
                {t("nextPage")}
              </Link>
            )}
          </nav>
        </section>
        {selected === null ? null : <ExplanationPanel line={selected} month={facts.month} closeHref={withQuery("")} />}
      </div>
    </div>
  );
}
