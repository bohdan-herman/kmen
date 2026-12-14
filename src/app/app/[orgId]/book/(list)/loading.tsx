import { Search } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { ColdStartHint } from "@/shared/ui/cold-start-hint";
import { SkeletonBlock } from "@/shared/ui/skeleton";
import { buttonClasses, ICON, INPUT_CLASSES } from "@/shared/ui/styles";

const CELL_WIDTHS = ["w-32", "w-48", "w-28", "w-32", "w-28", "w-24", "w-20", "w-20"] as const;

/**
 * The book's skeleton (04-screens §7): the real toolbar — title, search
 * and *Nová smlouva* where they will be (M9 review n9) — then 12 rows with
 * the column widths. Search waits for the page; *Nová smlouva* works.
 */
export default async function BookLoading({ params }: { params: Promise<{ orgId: string }> }) {
  const [{ orgId }, t, tb] = await Promise.all([params, getTranslations("Common"), getTranslations("Book")]);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-2 text-xl font-semibold">{tb("title")}</h1>
          <SkeletonBlock className="h-8 w-40" />
          <div className="relative w-full md:w-64">
            <Search size={16} {...ICON} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-subtle" />
            <input type="search" disabled aria-label={tb("search")} placeholder={tb("searchPlaceholder")} className={`${INPUT_CLASSES} pl-8`} />
          </div>
          <Link href={`/app/${orgId}/book/new`} className={`${buttonClasses("primary")} md:ml-auto`}>
            {tb("newPolicy")}
          </Link>
        </div>
      </div>
      <div className="flex animate-appear-delayed flex-col gap-4" role="status" aria-label={t("loading")}>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-4 w-48" />
          <ColdStartHint message={t("wakingDatabase")} />
        </div>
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
    </div>
  );
}
