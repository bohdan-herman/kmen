"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { buttonClasses } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";
import { useOnline } from "@/shared/ui/use-online";

interface AcceptInvitationProps {
  token: string;
  /** Server action; redirects into the organisation on success. */
  accept: (token: string) => Promise<Result<null>>;
}

export function AcceptInvitation({ token, accept }: AcceptInvitationProps) {
  const t = useTranslations("Invite");
  const tc = useTranslations("Common");
  const online = useOnline();
  const hydrated = useHydrated();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className={`${buttonClasses("primary", "md")} w-full md:w-auto md:self-start`}
        aria-busy={pending}
        disabled={!online || !hydrated}
        onClick={() => {
          if (pending) {
            return;
          }
          startTransition(async () => {
            const result = await accept(token);
            setFailed(!result.ok);
          });
        }}
      >
        {t("accept")}
      </button>
      {online ? null : <p className="text-sm text-fg-muted">{tc("offlineReason")}</p>}
      <p role="status" className="sr-only">
        {pending ? t("accepting") : ""}
      </p>
      {failed ? (
        <p role="alert" className="text-sm text-danger-text">
          {t("used")}
        </p>
      ) : null}
    </div>
  );
}
