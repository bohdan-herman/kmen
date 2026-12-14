"use client";

import { type ReactNode, useEffect, useRef } from "react";

/**
 * The settings sub-navigation (04 §11): a scrolling row below 1280 px whose
 * current section is scrolled into view on arrival, with a fade at the
 * edge that says there is more (M9 review m10); a column beside the page
 * from 1280 px.
 */
export function SettingsNav({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, []);
  return (
    <nav
      ref={ref}
      aria-label={label}
      className="-mx-1 flex shrink-0 gap-1 overflow-x-auto px-1 mask-r-from-90% xl:mx-0 xl:w-48 xl:flex-col xl:px-0 xl:mask-none"
    >
      {children}
    </nav>
  );
}
