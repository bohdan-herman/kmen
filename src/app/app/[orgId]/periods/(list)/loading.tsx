import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

/** Title, figures and five skeleton rows (04-screens §9.2 "loading"). */
export default async function PeriodsLoading() {
  const t = await getTranslations("Common");
  return (
    <div className="flex animate-appear-delayed flex-col gap-6" role="status" aria-label={t("loading")}>
      <div className="flex flex-col gap-2">
        <SkeletonBlock className="h-6 w-56" />
        <SkeletonBlock className="h-4 w-96 max-w-full" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      <div className="flex flex-col rounded-lg border border-line">
        {Array.from({ length: 5 }, (_, row) => (
          <div key={row} className="flex h-10 items-center gap-6 border-b border-line px-3 last:border-b-0">
            <SkeletonBlock className="h-4 w-32" />
            <SkeletonBlock className="h-4 w-20" />
            <SkeletonBlock className="ml-auto h-4 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}
