"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "react-aria-components";

import { formatMonth } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, FIELD_ERROR_CLASSES } from "@/shared/ui/styles";

import type { LibraryFileDto } from "../server/library";

interface DiscardFileProps {
  orgId: string;
  file: LibraryFileDto;
  discard: (input: { orgId: string; fileId: string }) => Promise<{ ok: boolean; code?: string }>;
}

/** "Zahodit soubor" with a confirmation that says what goes with it (03 §12 alertdialog). */
export function DiscardFile({ orgId, file, discard }: DiscardFileProps) {
  const t = useTranslations("Statements");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const month = formatMonth(file.month, locale);

  const confirm = async () => {
    setPending(true);
    setError(null);
    const result = await discard({ orgId, fileId: file.fileId });
    setPending(false);
    if (result.ok) {
      setOpen(false);
    } else {
      setError(result.code === "PERIOD_CLOSED" ? t("periodClosed", { month }) : t("discardFailed"));
    }
  };

  return (
    <>
      <Button className={buttonClasses("danger-ghost", "sm")} onPress={() => setOpen(true)}>
        {t("discard")}
      </Button>
      <AppDialog title={t("discardTitle", { name: file.name })} closeLabel={tc("close")} isOpen={open} onOpenChange={setOpen} size="sm" role="alertdialog">
        <div className="flex flex-col gap-4">
          <p className="text-base text-fg-muted">{t("discardBody", { month })}</p>
          {error === null ? null : (
            <p role="alert" className={FIELD_ERROR_CLASSES}>
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button className={buttonClasses("secondary")} onPress={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button className={buttonClasses("danger")} onPress={() => void confirm()} isDisabled={pending} aria-busy={pending}>
              {t("discardConfirm")}
            </Button>
          </div>
        </div>
      </AppDialog>
    </>
  );
}
