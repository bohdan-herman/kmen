import { getTranslations } from "next-intl/server";

import { SectionNotFound } from "@/shared/ui/section-not-found";

/** A missing or foreign period keeps the shell and leads back to its list (04 §12). */
export default async function NotFound() {
  const t = await getTranslations("NotFound.inShell");
  return <SectionNotFound title={t("period")} body={t("body")} section="periods" backLabel={t("back.periods")} />;
}
