"use client";

import { useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { buttonClasses } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";
import { useOnline } from "@/shared/ui/use-online";

/** Rendered on the server (src/features/orgs/server/copy.ts). */
export interface AcceptInvitationCopy {
  accept: string;
  accepting: string;
  used: string;
  offlineReason: string;
}

interface AcceptInvitationProps {
  copy: AcceptInvitationCopy;
  token: string;
  /** Server action; redirects into the organisation on success. */
  accept: (token: string) => Promise<Result<null>>;
}

export function AcceptInvitation({ copy, token, accept }: AcceptInvitationProps) {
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
        {copy.accept}
      </button>
      {online ? null : <p className="text-sm text-fg-muted">{copy.offlineReason}</p>}
      <p role="status" className="sr-only">
        {pending ? copy.accepting : ""}
      </p>
      {failed ? (
        <p role="alert" className="text-sm text-danger-text">
          {copy.used}
        </p>
      ) : null}
    </div>
  );
}
