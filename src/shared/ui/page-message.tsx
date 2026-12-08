import type { ReactNode } from "react";

interface PageMessageProps {
  title: string;
  body: string;
  action: ReactNode;
  /** Support code for unrecoverable errors, shown small and monospaced (03 §page error). */
  code?: string | undefined;
  codeLabel?: string | undefined;
}

/** Full-page system message: 404, 500 and other unrecoverable states (04 §12). */
export function PageMessage({ title, body, action, code, codeLabel }: PageMessageProps) {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-prose flex-col justify-center gap-3 px-4 py-12 md:px-6">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-md text-fg-muted">{body}</p>
      {code === undefined ? null : (
        <p className="text-xs text-fg-subtle">
          {codeLabel}: <code className="font-mono">{code}</code>
        </p>
      )}
      <div className="pt-2">{action}</div>
    </main>
  );
}

/** Support code shown to the user; the digest matches the server log entry. */
export function errorCode(error: unknown): string | undefined {
  if (error instanceof Error && "digest" in error && typeof error.digest === "string") {
    return `K-${error.digest}`;
  }
  return undefined;
}
