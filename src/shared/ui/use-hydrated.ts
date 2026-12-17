"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => undefined;

/**
 * False in the server HTML and until React has hydrated. Credential forms
 * keep their submit disabled until then: a native submit before hydration
 * would send the form without our handler.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
