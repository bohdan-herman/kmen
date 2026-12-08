"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import type { DeleteOrganizationFormState } from "../server/actions";

interface DeleteOrganizationProps {
  orgId: string;
  orgName: string;
  action: (state: DeleteOrganizationFormState, form: FormData) => Promise<DeleteOrganizationFormState>;
}

/** Danger zone (04-screens §11): typed confirmation of the organisation's name. */
export function DeleteOrganization({ orgId, orgName, action }: DeleteOrganizationProps) {
  const t = useTranslations("OrgSettings");
  const tc = useTranslations("Common");
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(action, { error: null, confirmName: "" });
  const error =
    state.error === "MISMATCH" ? t("deleteMismatch", { org: orgName }) : state.error === "DEMO_LOCKED" ? t("demoLocked") : state.error === "FAILED" ? t("deleteFailed") : undefined;

  return (
    <>
      <button type="button" className={`${buttonClasses("danger-ghost", "md")} -mx-3 self-start`} disabled={!online} onClick={() => setOpen(true)}>
        {t("deleteOpen")}
      </button>
      <AppDialog title={t("deleteTitle")} closeLabel={tc("close")} isOpen={open} onOpenChange={setOpen} size="sm" role="alertdialog">
        <form action={formAction} className="flex flex-col gap-4">
          <p className="text-base text-fg-muted">{t("deleteBody", { org: orgName })}</p>
          <input type="hidden" name="orgId" value={orgId} />
          <div className="flex flex-col gap-1">
            <label htmlFor="confirm-name" className={LABEL_CLASSES}>
              {t.rich("deleteConfirmLabel", {
                org: orgName,
                name: (chunks) => <span className="font-semibold">{chunks}</span>,
              })}
            </label>
            <input
              id="confirm-name"
              name="confirmName"
              autoComplete="off"
              defaultValue={state.confirmName}
              className={INPUT_CLASSES}
              aria-invalid={error === undefined ? undefined : true}
              aria-describedby={error === undefined ? undefined : "confirm-name-error"}
            />
            {error === undefined ? null : (
              <p id="confirm-name-error" className={FIELD_ERROR_CLASSES}>
                {error}
              </p>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <button type="button" className={buttonClasses("ghost", "md")} onClick={() => setOpen(false)}>
              {tc("cancel")}
            </button>
            <button type="submit" className={buttonClasses("danger", "md")} aria-busy={pending}>
              {t("deleteConfirm")}
            </button>
          </div>
          <p role="status" className="sr-only">
            {pending ? t("deleting") : ""}
          </p>
        </form>
      </AppDialog>
    </>
  );
}
