import { getTranslations } from "next-intl/server";

import { SectionNotFound } from "@/shared/ui/section-not-found";

/** A missing or foreign import keeps the shell and leads back to its list (04 §12). */
export default async function NotFound() {
  const t = await getTranslations("NotFound.inShell");
  return <SectionNotFound title={t("import")} body={t("body")} section="statements" backLabel={t("back.statements")} />;
}
