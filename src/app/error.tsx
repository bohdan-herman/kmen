"use client";

import { useTranslations } from "next-intl";

import { errorCode, PageMessage } from "@/shared/ui/page-message";

interface ErrorPageProps {
  error: unknown;
  retry: () => void;
}

export default function ErrorPage({ error, retry }: ErrorPageProps) {
  const t = useTranslations("Error");

  return (
    <PageMessage
      title={t("title")}
      body={t("body")}
      code={errorCode(error)}
      codeLabel={t("codeLabel")}
      action={
        <button
          type="button"
          onClick={retry}
          className="h-(--k-control-md) rounded-md bg-accent px-3 font-medium text-on-accent transition-colors duration-(--k-dur-1) ease-standard hover:bg-accent-hover"
        >
          {t("action")}
        </button>
      }
    />
  );
}
