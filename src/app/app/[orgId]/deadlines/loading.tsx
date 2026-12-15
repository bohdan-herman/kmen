import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

/** Deadlines skeleton (04-screens §10): 3 section headers and 6 two-line rows. */
export default async function DeadlinesLoading() {
  const t = await getTranslations("Common");
  return (
    <div className="flex animate-appear-delayed flex-col gap-6" role="status" aria-label={t("loading")}>
      <div className="flex flex-wrap items-center gap-3">
        <SkeletonBlock className="h-7 w-28" />
        <SkeletonBlock className="h-8 w-32" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      {[2, 3, 1].map((rows, section) => (
        <div key={section} className="flex flex-col gap-2">
          <SkeletonBlock className="h-4 w-40" />
          {Array.from({ length: rows }, (_, row) => (
            <div key={row} className="flex h-14 items-start gap-4 border-b border-line py-2">
              <SkeletonBlock className="h-4 w-20" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <SkeletonBlock className="h-4 w-72 max-w-full" />
                <SkeletonBlock className="h-3.5 w-96 max-w-full" />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
