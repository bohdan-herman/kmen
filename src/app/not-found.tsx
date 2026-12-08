import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageMessage } from "@/shared/ui/page-message";

export default async function NotFound() {
  const t = await getTranslations("NotFound");

  return (
    <PageMessage
      title={t("title")}
      body={t("body")}
      action={
        <Link href="/" className="text-accent-text underline underline-offset-2">
          {t("action")}
        </Link>
      }
    />
  );
}
