"use client";

import { useTranslations } from "next-intl";

import { AppToastRegion } from "@/shared/ui/toast";

/** One toast region for the ledger pages' dialogs. */
export function LedgerToasts() {
  const t = useTranslations("Ledger");
  return <AppToastRegion label={t("toasts")} closeLabel={t("close.cancel")} />;
}
