"use client";

import { useEffect, useState } from "react";

/** Seconds left of a rate-limit wait, ticking down to 0 (04-screens §1 "Rate-limited"). */
export function useCountdown(): { seconds: number; start: (seconds: number) => void } {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (seconds <= 0) {
      return undefined;
    }
    const timer = window.setTimeout(() => setSeconds((left) => left - 1), 1_000);
    return () => window.clearTimeout(timer);
  }, [seconds]);
  return { seconds, start: setSeconds };
}
