import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageMessage } from "@/shared/ui/page-message";
import { buttonClasses } from "@/shared/ui/styles";

export default async function NotFound() {
  const t = await getTranslations("NotFound");

  return (
    <PageMessage
      title={t("title")}
      body={t("body")}
      action={
        <Link href="/app" className={buttonClasses("secondary", "md")}>
          {t("action")}
        </Link>
      }
    />
  );
}
