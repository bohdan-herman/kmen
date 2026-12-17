import { ColdStartHint } from "./cold-start-hint";
import { SkeletonBlock } from "./skeleton";

/** The generic loading state of a tenant page: title, context line and rows, shown after 300 ms (04-screens §0). */
export function PageSkeleton({ label, wakingDatabase }: { label: string; wakingDatabase: string }) {
  return (
    <div className="flex animate-appear-delayed flex-col gap-6" role="status" aria-label={label}>
      <div className="flex flex-col gap-2">
        <SkeletonBlock className="h-7 w-48" />
        <SkeletonBlock className="h-4.5 w-80 max-w-full" />
        <ColdStartHint message={wakingDatabase} />
      </div>
      <div className="flex flex-col gap-3">
        {Array.from({ length: 5 }, (_, i) => (
          <SkeletonBlock key={i} className="h-8 w-full max-w-form" />
        ))}
      </div>
    </div>
  );
}
