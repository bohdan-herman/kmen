"use client";

import { ERROR_COPY } from "@/i18n/error-copy";
import { useAppLocale } from "@/i18n/locale-context";
import { errorCode, PageMessage } from "@/shared/ui/page-message";
import { buttonClasses } from "@/shared/ui/styles";

interface ErrorPageProps {
  error: unknown;
  retry: () => void;
}

/** Wraps every route, so it reads its copy from ERROR_COPY rather than next-intl (ADR 0016). */
export default function ErrorPage({ error, retry }: ErrorPageProps) {
  const copy = ERROR_COPY[useAppLocale()];

  return (
    <PageMessage
      title={copy.title}
      body={copy.body}
      code={errorCode(error)}
      codeLabel={copy.codeLabel}
      action={
        <button type="button" onClick={retry} className={buttonClasses("primary", "md")}>
          {copy.action}
        </button>
      }
    />
  );
}
