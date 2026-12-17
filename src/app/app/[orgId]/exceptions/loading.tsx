import { getTranslations } from "next-intl/server";

import { DetailSkeleton } from "@/features/matching/components/inbox/inbox-detail";
import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";

/** Group headers and 8 skeleton rows, and the detail pane's skeleton (04-screens §6 "loading"). */
export default async function ExceptionsLoading() {
  const t = await getTranslations("Common");
  return (
    <div className="-mx-4 -mt-6 flex animate-appear-delayed flex-col md:-mx-5 xl:-mx-6" role="status" aria-label={t("loading")}>
      <div className="flex h-11 items-center gap-2 border-b border-line px-4 md:px-5 xl:px-6">
        <SkeletonBlock className="h-4 w-28" />
        <SkeletonBlock className="h-4 w-48" />
        <ColdStartHint message={t("wakingDatabase")} />
      </div>
      <div className="xl:grid xl:grid-cols-[minmax(420px,40%)_minmax(0,1fr)]">
        <div className="bg-sunken xl:border-r xl:border-line-strong">
          {[0, 1].map((group) => (
            <div key={group}>
              <div className="flex h-10 items-center gap-2 border-b border-line px-4">
                <SkeletonBlock className="h-4 w-64" />
                <SkeletonBlock className="h-4 w-8" />
              </div>
              {Array.from({ length: group === 0 ? 8 : 0 }, (_, row) => (
                <div key={row} className="flex h-(--k-row-inbox) items-center gap-3 border-b border-line px-4">
                  <SkeletonBlock className="hidden size-4 md:block" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <SkeletonBlock className="h-4 w-48" />
                    <SkeletonBlock className="h-3 w-32" />
                  </div>
                  <SkeletonBlock className="h-4 w-20" />
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="hidden xl:block">
          <DetailSkeleton />
        </div>
      </div>
    </div>
  );
}
