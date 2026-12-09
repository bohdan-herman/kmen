"use client";

import { Check, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { buttonClasses, ICON } from "@/shared/ui/styles";

/** How long a success line stays visible, as in the members screen (04 §11.1). */
const STATUS_MS = 6_000;

export interface StatusMessage {
  text: string;
  tone: "success" | "error";
  /** An undo-style action next to the text (*Zpět*). */
  action?: { label: string; run: () => void };
}

/**
 * An announced result line next to the table (stands in for toasts until the
 * toast component exists): success fades after 6 s, errors stay until the
 * next action.
 */
export function useStatusLine() {
  const [message, setMessage] = useState<StatusMessage | null>(null);
  useEffect(() => {
    if (message === null || message.tone === "error") {
      return undefined;
    }
    const timer = window.setTimeout(() => setMessage(null), STATUS_MS);
    return () => window.clearTimeout(timer);
  }, [message]);
  return [message, setMessage] as const;
}

export function StatusLine({ message }: { message: StatusMessage | null }) {
  return (
    <p role="status" className={message === null ? "sr-only" : `flex items-center gap-1.5 text-sm ${message.tone === "success" ? "text-success-text" : "text-danger-text"}`}>
      {message === null ? null : message.tone === "success" ? <Check size={16} {...ICON} className="shrink-0" /> : <CircleAlert size={16} {...ICON} className="shrink-0" />}
      {message?.text}
      {message?.action === undefined ? null : (
        <button type="button" onClick={message.action.run} className={buttonClasses("link")}>
          {message.action.label}
        </button>
      )}
    </p>
  );
}
