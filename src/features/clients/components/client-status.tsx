"use client";

import { Check } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { ICON } from "@/shared/ui/styles";

const STATUS_MS = 6_000;

/** A visible, announced success line (stands in for toasts until they exist). */
export function useClientStatus(): readonly [ReactNode, (text: string) => void] {
  const [text, setText] = useState("");
  useEffect(() => {
    if (text === "") {
      return undefined;
    }
    const timer = window.setTimeout(() => setText(""), STATUS_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  const node = (
    <p role="status" className={text === "" ? "sr-only" : "flex items-center gap-1.5 text-sm text-success-text"}>
      {text === "" ? null : <Check size={16} {...ICON} className="shrink-0" />}
      {text}
    </p>
  );
  return [node, setText] as const;
}
