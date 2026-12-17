import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

/** Loading overview (04-screens §2): the sentence line, four figure blocks and five rows, after 300 ms. */
export async function OverviewSkeleton() {
  const t = await getTranslations("Common");
  return (
    <div className="flex animate-appear-delayed flex-col gap-8" role="status" aria-label={t("loading")}>
      <div className="flex flex-col gap-2">
        <SkeletonBlock className="h-7 w-48" />
        <SkeletonBlock className="h-5 w-full max-w-prose" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      <div className="grid grid-cols-2 gap-y-6 border-y border-line py-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 pr-4">
            <SkeletonBlock className="h-4 w-24" />
            <SkeletonBlock className="h-8 w-32" />
            <SkeletonBlock className="h-4 w-28" />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {Array.from({ length: 5 }, (_, i) => (
          <SkeletonBlock key={i} className="h-8 w-full max-w-form" />
        ))}
      </div>
    </div>
  );
}
