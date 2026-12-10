import { getTranslations } from "next-intl/server";

import { PageSkeleton } from "@/shared/ui/page-skeleton";

/**
 * Loading state of the overview. Skeletons live in route groups next to the
 * list pages only: a `loading.tsx` above a detail page would start the
 * response before `notFound()` runs, and a foreign id must answer HTTP 404
 * (architecture §6.1, US-02).
 */
export default async function OverviewLoading() {
  const t = await getTranslations("Common");
  return <PageSkeleton label={t("loading")} wakingDatabase={t("wakingDatabase")} />;
}
