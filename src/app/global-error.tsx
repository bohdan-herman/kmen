"use client";

import "./globals.css";

import cs from "@/i18n/messages/cs.json";
import en from "@/i18n/messages/en.json";
import { errorCode } from "@/shared/ui/page-message";

interface GlobalErrorProps {
  error: unknown;
  retry: () => void;
}

/**
 * Replaces the root layout when it fails, so there is no translation provider
 * and no locale: the message is shown in Czech and English.
 */
export default function GlobalError({ error, retry }: GlobalErrorProps) {
  const code = errorCode(error);

  return (
    <html lang="cs">
      <body>
        <main id="main" className="mx-auto flex min-h-dvh max-w-prose flex-col justify-center gap-3 px-4 py-12 md:px-6">
          <h1 className="text-xl font-semibold">{cs.Error.title}</h1>
          <p className="text-md text-fg-muted">{cs.Error.body}</p>
          <p lang="en" className="text-md text-fg-muted">
            {en.Error.title} {en.Error.body}
          </p>
          {code === undefined ? null : (
            <p className="text-xs text-fg-subtle">
              {cs.Error.codeLabel} / {en.Error.codeLabel}: <code className="font-mono">{code}</code>
            </p>
          )}
          <div className="pt-2">
            <button
              type="button"
              onClick={retry}
              className="h-(--k-control-md) rounded-md bg-accent px-3 font-medium text-on-accent hover:bg-accent-hover"
            >
              {cs.Error.action} / {en.Error.action}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
