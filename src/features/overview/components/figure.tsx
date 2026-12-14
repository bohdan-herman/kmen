import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { buttonClasses } from "@/shared/ui/styles";

/** One overview figure (04-screens §2): label, `text-2xl` value, one quiet line under it. */
export function Figure({ label, value, hint, extra = null }: { label: string; value: string; hint: string | null; extra?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 pr-4">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
      {hint === null ? null : <dd className="text-sm text-fg-muted">{hint}</dd>}
      {extra === null ? null : <dd className="text-sm text-fg-muted">{extra}</dd>}
    </div>
  );
}

/** A figure that could not be loaded: `—` and a retry; the others still render (partial state). */
export async function FigureFailed({ label, retryHref }: { label: string; retryHref: string }) {
  const t = await getTranslations("Overview");
  return (
    <div className="flex min-w-0 flex-col gap-1 pr-4">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="text-2xl font-semibold">—</dd>
      <dd className="text-sm text-fg-muted">
        {t("figures.failed")} ·{" "}
        <Link href={retryHref} className={buttonClasses("link")}>
          {t("figures.retry")}
        </Link>
      </dd>
    </div>
  );
}
