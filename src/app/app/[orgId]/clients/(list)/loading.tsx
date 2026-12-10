import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

const CELL_WIDTHS = ["w-56", "w-32", "w-28", "w-24"] as const;

/** The clients list skeleton: search, then 12 rows with the column widths. */
export default async function ClientsLoading() {
  const t = await getTranslations("Common");
  return (
    <div className="flex animate-appear-delayed flex-col gap-4" role="status" aria-label={t("loading")}>
      <div className="flex flex-wrap items-center gap-2">
        <SkeletonBlock className="h-7 w-24" />
        <SkeletonBlock className="h-8 w-72 max-w-full" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      <div className="flex flex-col">
        {Array.from({ length: 12 }, (_, row) => (
          <div key={row} className="flex h-(--k-row-compact) items-center gap-4 border-b border-line">
            {CELL_WIDTHS.map((width, col) => (
              <SkeletonBlock key={col} className={`h-4 ${width} ${col > 1 ? "hidden md:block" : ""}`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
