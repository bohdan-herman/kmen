"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const INTERVAL_MS = 2_000;
const LIMIT_MS = 60_000;

/**
 * While an import is still matching (04-screens §5 "partial"), re-renders
 * the page every two seconds for up to a minute so the step and then the
 * results appear without a reload.
 */
export function RefreshWhileMatching() {
  const router = useRouter();
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > LIMIT_MS) {
        window.clearInterval(timer);
        return;
      }
      router.refresh();
    }, INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
