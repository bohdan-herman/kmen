"use client";

import { useTranslations } from "next-intl";

import { errorCode, PageMessage } from "@/shared/ui/page-message";
import { buttonClasses } from "@/shared/ui/styles";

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
          className={buttonClasses("primary", "md")}
        >
          {t("action")}
        </button>
      }
    />
  );
}
