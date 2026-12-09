"use client";

import { useTranslations } from "next-intl";

import { errorCode } from "@/shared/ui/page-message";
import { SectionError } from "@/shared/ui/section-error";
import { buttonClasses } from "@/shared/ui/styles";

/** Payouts failed to load: the shell stays and a retry is offered. */
export default function PayoutsError({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("Common");
  const te = useTranslations("Error");
  const code = errorCode(error);
  return (
    <SectionError
      title={te("title")}
      body={code === undefined ? t("sectionError") : `${t("sectionError")} ${te("codeLabel")}: ${code}`}
      action={
        <button type="button" onClick={retry} className={buttonClasses("secondary", "md")}>
          {t("retry")}
        </button>
      }
    />
  );
}
