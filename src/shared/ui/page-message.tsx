import type { ReactNode } from "react";

interface PageMessageProps {
  title: string;
  body: string;
  action: ReactNode;
  /** Support code for unrecoverable errors, shown small and monospaced (03 §page error). */
  code?: string | undefined;
  codeLabel?: string | undefined;
}

/**
 * Full-page system message: 404, 500 and other unrecoverable states (04 §12),
 * in the standalone layout of the auth pages — wordmark top left, one column
 * at the same left edge.
 */
export function PageMessage({ title, body, action, code, codeLabel }: PageMessageProps) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-4 pt-4 md:px-6 md:pt-6">
        <p className="text-lg font-semibold text-fg">Kmen</p>
      </header>
      <main id="main" className="flex-1 px-4 pt-8 pb-12 md:px-6 md:pt-16 xl:px-24">
        <div className="flex max-w-prose flex-col gap-3">
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="text-md text-fg-muted">{body}</p>
          {code === undefined ? null : (
            <p className="text-xs text-fg-subtle">
              {codeLabel}: <code className="font-mono">{code}</code>
            </p>
          )}
          <div className="pt-2">{action}</div>
        </div>
      </main>
    </div>
  );
}

/** Support code shown to the user; the digest matches the server log entry. */
export function errorCode(error: unknown): string | undefined {
  if (error instanceof Error && "digest" in error && typeof error.digest === "string") {
    return `K-${error.digest}`;
  }
  return undefined;
}
