import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

/** The library grid's skeleton: 11 insurers × 6 months, shown after 300 ms (04-screens §3). */
export default async function StatementsLoading() {
  const t = await getTranslations("Common");
  return (
    <div className="flex animate-appear-delayed flex-col gap-6" role="status" aria-label={t("loading")}>
      <div className="flex flex-col gap-2">
        <SkeletonBlock className="h-7 w-32" />
        <SkeletonBlock className="h-4.5 w-96 max-w-full" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      <div className="flex flex-col gap-1">
        {Array.from({ length: 11 }, (_, row) => (
          <div key={row} className="flex h-8 items-center gap-2">
            <SkeletonBlock className="h-4 w-48" />
            {Array.from({ length: 6 }, (_, col) => (
              <SkeletonBlock key={col} className={`h-4 ${col === 5 ? "w-40" : "w-20"} ${col < 3 ? "hidden xl:block" : ""}`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
