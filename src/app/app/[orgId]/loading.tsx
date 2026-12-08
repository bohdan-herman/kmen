import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

/** Loading state for tenant pages: title, context line and rows, shown after 300 ms (04-screens §0). */
export default async function OrganizationLoading() {
  const t = await getTranslations("Common");
  return (
    <div className="flex animate-appear-delayed flex-col gap-6" role="status" aria-label={t("loading")}>
      <div className="flex flex-col gap-2">
        <SkeletonBlock className="h-7 w-48" />
        <SkeletonBlock className="h-4.5 w-80 max-w-full" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      <div className="flex flex-col gap-3">
        {Array.from({ length: 5 }, (_, i) => (
          <SkeletonBlock key={i} className="h-8 w-full max-w-form" />
        ))}
      </div>
    </div>
  );
}
