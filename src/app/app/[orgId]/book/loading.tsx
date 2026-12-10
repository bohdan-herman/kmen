import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

const CELL_WIDTHS = ["w-32", "w-48", "w-28", "w-32", "w-28", "w-24", "w-20", "w-20"] as const;

/** The book's skeleton (04-screens §7): toolbar, then 12 rows with the column widths. */
export default async function BookLoading() {
  const t = await getTranslations("Common");
  return (
    <div className="flex animate-appear-delayed flex-col gap-4" role="status" aria-label={t("loading")}>
      <div className="flex flex-wrap items-center gap-2">
        <SkeletonBlock className="h-7 w-20" />
        <SkeletonBlock className="h-8 w-40" />
        <SkeletonBlock className="h-8 w-64 max-w-full" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      <SkeletonBlock className="h-4 w-48" />
      <div className="flex flex-col">
        {Array.from({ length: 12 }, (_, row) => (
          <div key={row} className="flex h-(--k-row-compact) items-center gap-4 border-b border-line">
            {CELL_WIDTHS.map((width, col) => (
              <SkeletonBlock key={col} className={`h-4 ${width} ${col > 2 ? "hidden md:block" : ""}`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
