"use client";

import { Check } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

import { ICON } from "@/shared/ui/styles";

/** How long an in-place success stays visible (04 §11.1). */
export const STATUS_MS = 6_000;

const ShowStatus = createContext<(text: string) => void>(() => undefined);

/**
 * A visible, announced success line for a section whose rows disappear after
 * the action (a removed member, a revoked invitation). Stands in for toasts
 * until the toast component exists (M1 review: success must be visible in place).
 */
export function SectionStatus({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (text === "") {
      return undefined;
    }
    const timer = window.setTimeout(() => setText(""), STATUS_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <ShowStatus.Provider value={setText}>
      <p role="status" className={text === "" ? "sr-only" : "flex items-center gap-1.5 text-sm text-success-text"}>
        {text === "" ? null : <Check size={16} {...ICON} className="shrink-0" />}
        {text}
      </p>
      {children}
    </ShowStatus.Provider>
  );
}

export function useSectionStatus(): (text: string) => void {
  return useContext(ShowStatus);
}
