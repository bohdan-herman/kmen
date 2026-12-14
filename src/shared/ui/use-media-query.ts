"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether a media query matches, kept in sync with the window. False in the
 * server HTML and until hydration, so the narrow layout is the default.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
