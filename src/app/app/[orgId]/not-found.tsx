import { getTranslations } from "next-intl/server";

import { SectionNotFound } from "@/shared/ui/section-not-found";

/** Anything missing inside an organisation keeps the shell (04 §12). */
export default async function NotFound() {
  const t = await getTranslations("NotFound.inShell");
  return <SectionNotFound title={t("generic")} body={t("body")} section="" backLabel={t("back.overview")} />;
}
