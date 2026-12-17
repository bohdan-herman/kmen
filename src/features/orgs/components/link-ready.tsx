"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { buttonClasses, DESCRIPTION_CLASSES, ICON, LABEL_CLASSES } from "@/shared/ui/styles";

/** How long the copy button says "Copied" (04 §11.1). */
const COPIED_MS = 2_000;

type CopyState = "idle" | "copied" | "manual";

interface LinkReadyProps {
  url: string;
  /** Names the link block, e.g. "Odkaz s pozvánkou". */
  label: string;
  /** Lifetime and how to hand the link over. */
  note: string;
  testId: string;
  onDone: () => void;
}

/** Selects the text of an element, so a refused clipboard leaves the link ready for ⌘C / Ctrl+C. */
function selectText(element: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * The link-ready view of invitations and password reset links (04 §11.1):
 * the link shown once and readable in full, copying as the focused primary
 * action, and a manual fallback when the clipboard is refused.
 */
export function LinkReady({ url, label, note, testId, onDone }: LinkReadyProps) {
  const t = useTranslations("Members");
  const [copy, setCopy] = useState<CopyState>("idle");
  const copyButton = useRef<HTMLButtonElement>(null);
  const linkBlock = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    copyButton.current?.focus();
  }, []);

  useEffect(() => {
    if (copy !== "copied") {
      return undefined;
    }
    const timer = window.setTimeout(() => setCopy("idle"), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copy]);

  function copyLink() {
    navigator.clipboard.writeText(url).then(
      () => setCopy("copied"),
      () => {
        setCopy("manual");
        if (linkBlock.current !== null) {
          selectText(linkBlock.current);
        }
      },
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className={LABEL_CLASSES}>{label}</p>
        <p
          ref={linkBlock}
          data-testid={testId}
          className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-sm break-all text-fg select-all"
        >
          {url}
        </p>
        {copy === "manual" ? (
          <p role="alert" className="text-sm text-fg">
            {t("copyFailed")}
          </p>
        ) : null}
        <p className={DESCRIPTION_CLASSES}>{note}</p>
      </div>
      <div className="flex flex-col gap-2 md:flex-row-reverse md:justify-start">
        <button ref={copyButton} type="button" className={`${buttonClasses("primary", "md")} w-full md:w-auto`} onClick={copyLink}>
          {copy === "copied" ? <Check size={16} {...ICON} className="shrink-0" /> : <Copy size={16} {...ICON} className="shrink-0" />}
          {copy === "copied" ? t("copied") : t("copyLink")}
        </button>
        <button type="button" className={`${buttonClasses("secondary", "md")} w-full md:w-auto`} onClick={onDone}>
          {t("done")}
        </button>
      </div>
      <p role="status" className="sr-only">
        {copy === "copied" ? t("copied") : ""}
      </p>
    </div>
  );
}
