"use client";

import "./globals.css";

import { ERROR_COPY } from "@/i18n/error-copy";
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
          <h1 className="text-xl font-semibold">{ERROR_COPY.cs.title}</h1>
          <p className="text-md text-fg-muted">{ERROR_COPY.cs.body}</p>
          <p lang="en" className="text-md text-fg-muted">
            {ERROR_COPY.en.title} {ERROR_COPY.en.body}
          </p>
          {code === undefined ? null : (
            <p className="text-xs text-fg-subtle">
              {ERROR_COPY.cs.codeLabel} / {ERROR_COPY.en.codeLabel}: <code className="font-mono">{code}</code>
            </p>
          )}
          <div className="pt-2">
            <button
              type="button"
              onClick={retry}
              className="h-(--k-control-md) rounded-md bg-accent px-3 font-medium text-on-accent hover:bg-accent-hover"
            >
              {ERROR_COPY.cs.action} / {ERROR_COPY.en.action}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
