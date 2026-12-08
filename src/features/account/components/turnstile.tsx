"use client";

import { useEffect, useRef } from "react";

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | undefined;

/**
 * Loads Turnstile once. The script is inserted by our own (nonced) code, so
 * the CSP's 'strict-dynamic' trusts it without a host allow-list (ADR 0015).
 */
function loadTurnstile(): Promise<TurnstileApi> {
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile === undefined ? reject(new Error("turnstile missing")) : resolve(window.turnstile));
    script.onerror = () => {
      scriptPromise = undefined;
      reject(new Error("turnstile failed to load"));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

interface TurnstileProps {
  siteKey: string;
  language: string;
  /** Called with a fresh token, or null when it expired or the check failed. */
  onToken: (token: string | null) => void;
  onError: () => void;
  /** Increment to get a new token after a failed submit (tokens are single-use). */
  resetKey: number;
}

/** Cloudflare Turnstile on sign-up (T-AUTH-02); invisible unless Cloudflare needs an interaction. */
export function Turnstile({ siteKey, language, onToken, onError, resetKey }: TurnstileProps) {
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadTurnstile()
      .then((api) => {
        if (cancelled || container.current === null) {
          return;
        }
        const id = api.render(container.current, {
          sitekey: siteKey,
          language,
          appearance: "interaction-only",
          callback: (token: string) => onToken(token),
          "expired-callback": () => onToken(null),
          "error-callback": () => {
            onToken(null);
            onError();
          },
        });
        widget.current = { api, id };
      })
      .catch(() => {
        if (!cancelled) {
          onError();
        }
      });
    return () => {
      cancelled = true;
      if (widget.current !== null) {
        widget.current.api.remove(widget.current.id);
        widget.current = null;
      }
    };
  }, [siteKey, language, onToken, onError]);

  useEffect(() => {
    if (resetKey > 0 && widget.current !== null) {
      widget.current.api.reset(widget.current.id);
    }
  }, [resetKey]);

  // `contents`: the (usually empty, invisible) widget adds no gap to the form.
  return <div ref={container} className="contents" />;
}
