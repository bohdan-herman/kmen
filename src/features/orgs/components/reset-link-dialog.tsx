"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import type { ErrorCode, Result } from "@/server/errors";
import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import { LinkReady } from "./link-ready";

interface ResetLinkDialogProps {
  orgId: string;
  membershipId: string;
  name: string;
  isDisabled: boolean;
  issue: (orgId: string, input: unknown) => Promise<Result<{ url: string }>>;
}

const REFUSALS: Partial<Record<ErrorCode, "resetNotAllowed" | "rateLimited" | "demoLocked">> = {
  RESET_NOT_ALLOWED: "resetNotAllowed",
  RATE_LIMITED: "rateLimited",
  DEMO_LOCKED: "demoLocked",
};

/**
 * Row action *Odkaz pro obnovení hesla* (04-screens §11.1, ADR 0017): a
 * confirmation, then the same link-ready view as invitations. The database
 * refuses members who also belong to an organisation the owner does not own.
 */
export function ResetLinkDialog({ orgId, membershipId, name, isDisabled, issue }: ResetLinkDialogProps) {
  const t = useTranslations("Members");
  const tc = useTranslations("Common");
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setUrl(null);
      setError(null);
    }
  }

  function create() {
    if (pending) {
      return;
    }
    startTransition(async () => {
      const result = await issue(orgId, { membershipId });
      if (result.ok) {
        setUrl(result.value.url);
      } else {
        setError(t(REFUSALS[result.code] ?? "resetFailed"));
      }
    });
  }

  return (
    <>
      <button
        type="button"
        className={`${buttonClasses("ghost", "sm")} text-fg-muted`}
        aria-label={t("resetLinkFor", { name })}
        disabled={isDisabled || !online}
        onClick={() => toggle(true)}
      >
        {t("resetLink")}
      </button>
      <AppDialog
        title={url === null ? t("resetTitle") : t("inviteLinkReady")}
        closeLabel={tc("close")}
        isOpen={open}
        onOpenChange={toggle}
        size="sm"
        role={url === null ? "alertdialog" : "dialog"}
      >
        {url === null ? (
          <div className="flex flex-col gap-4">
            <p className="text-base text-fg-muted">{t("resetBody")}</p>
            {error === null ? null : (
              <p role="alert" className="text-sm text-danger-text">
                {error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <button type="button" className={buttonClasses("ghost", "md")} onClick={() => toggle(false)}>
                {tc("cancel")}
              </button>
              <button type="button" className={buttonClasses("primary", "md")} aria-busy={pending} disabled={!online} onClick={create}>
                {t("resetCreate")}
              </button>
            </div>
            <p role="status" className="sr-only">
              {pending ? t("inviteCreating") : ""}
            </p>
          </div>
        ) : (
          <LinkReady url={url} label={t("resetLinkLabel")} note={t("resetLinkNote")} testId="reset-link" onDone={() => toggle(false)} />
        )}
      </AppDialog>
    </>
  );
}
