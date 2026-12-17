import { getTranslations } from "next-intl/server";

import { PageSkeleton } from "@/shared/ui/page-skeleton";

/** Loading state of the settings pages (none of them takes an object id). */
export default async function SettingsLoading() {
  const t = await getTranslations("Common");
  return <PageSkeleton label={t("loading")} wakingDatabase={t("wakingDatabase")} />;
}
