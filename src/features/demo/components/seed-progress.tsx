"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useHydrated } from "@/shared/ui/use-hydrated";

/** How often the overview re-reads the seed's progress while it runs. */
const REFRESH_MS = 3_000;

/**
 * "Vytvářím ukázkovou kancelář · krok 3 z 15 (…)" (04-screens §2): a
 * determinate bar that refreshes the server-rendered overview until the
 * seed job is done, when the page shows the brokerage instead. The fill is
 * drawn after hydration: the CSP refuses a server-rendered `style` attribute.
 */
export function SeedProgress({ label, text, note, step, of }: { label: string; text: string; note: string; step: number; of: number }) {
  const router = useRouter();
  const hydrated = useHydrated();
  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [router]);
  return (
    <section aria-label={label} className="flex max-w-prose flex-col gap-2">
      <p className="text-md text-fg" aria-live="polite">
        {text}
      </p>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={step} className="h-1 overflow-hidden rounded-full bg-fill">
        {hydrated ? (
          <div className="h-full origin-left bg-accent transition-transform duration-(--k-dur-5) ease-standard motion-reduce:transition-none" style={{ transform: `scaleX(${step / of})` }} />
        ) : null}
      </div>
      <p className="text-sm text-fg-muted">{note}</p>
    </section>
  );
}
