"use client";

import { useEffect, useState } from "react";

/**
 * After 2 s of loading, says why (04-screens §0 "Cold start"): the first
 * request after Neon scales to zero waits for the database to wake up.
 */
export function ColdStartHint({ message }: { message: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 2_000);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? <p className="text-sm text-fg-muted">{message}</p> : null;
}
