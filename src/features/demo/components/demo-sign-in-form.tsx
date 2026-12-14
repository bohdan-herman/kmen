"use client";

import { useCallback, useState } from "react";

import { Turnstile } from "@/features/account/components/turnstile";
import { buttonClasses } from "@/shared/ui/styles";
import type { DemoAccountKind } from "@/shared/demo-accounts";

export interface DemoTurnstile {
  siteKey: string;
  /** Language of the widget. */
  language: string;
}

/**
 * One demo account's sign-in: a plain form posting to `/api/demo/sign-in`,
 * with a Turnstile token the server verifies (SEC-01). The widget is
 * invisible unless Cloudflare needs an interaction; the button waits for its
 * first answer and is enabled again if the widget fails, so the server can
 * explain the refusal.
 */
export function DemoSignInForm({ account, label, turnstile }: { account: DemoAccountKind; label: string; turnstile: DemoTurnstile }) {
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const onToken = useCallback((value: string | null) => setToken(value), []);
  const onError = useCallback(() => setFailed(true), []);
  const waiting = token === null && !failed;
  return (
    <form method="post" action="/api/demo/sign-in">
      <input type="hidden" name="account" value={account} />
      <input type="hidden" name="turnstileToken" value={token ?? ""} />
      <Turnstile siteKey={turnstile.siteKey} language={turnstile.language} onToken={onToken} onError={onError} resetKey={0} />
      <button type="submit" disabled={waiting} aria-busy={waiting} className={`${buttonClasses("secondary")} w-full lg:w-auto`}>
        {label}
      </button>
    </form>
  );
}
