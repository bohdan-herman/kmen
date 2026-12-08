"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import type { MemberRole } from "@/server/db/generated/enums";
import type { ErrorCode, Result } from "@/server/errors";
import { AppDialog } from "@/shared/ui/dialog";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

type Action = (orgId: string, input: unknown) => Promise<Result<null>>;

function errorMessage(t: ReturnType<typeof useTranslations<"Members">>, code: ErrorCode): string {
  if (code === "LAST_OWNER") {
    return t("lastOwner");
  }
  if (code === "VALIDATION") {
    return t("advisorNeedsIdentity");
  }
  return t("actionFailed");
}

interface RoleSelectProps {
  orgId: string;
  membershipId: string;
  name: string;
  role: MemberRole;
  hasAdvisorIdentity: boolean;
  isDisabled: boolean;
  updateRole: Action;
}

/**
 * Changes a member's role at once; on failure the select returns to the
 * previous role and says why (e.g. the last owner, 04-screens §11).
 */
export function RoleSelect({ orgId, membershipId, name, role, hasAdvisorIdentity, isDisabled, updateRole }: RoleSelectProps) {
  const t = useTranslations("Members");
  const online = useOnline();
  const [selected, setSelected] = useState<string>(role);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const roles: MemberRole[] = hasAdvisorIdentity ? ["owner", "manager", "advisor"] : ["owner", "manager"];

  return (
    <div className="flex flex-col gap-1">
      <SelectField
        ariaLabel={t("roleLabel", { name })}
        size="sm"
        options={roles.map((value) => ({ id: value, label: t(`roleNames.${value}`) }))}
        selectedKey={selected}
        isDisabled={isDisabled || pending || !online}
        onSelectionChange={(next) => {
          if (next === selected) {
            return;
          }
          const previous = selected;
          setSelected(next);
          setMessage(null);
          startTransition(async () => {
            const result = await updateRole(orgId, { membershipId, role: next });
            if (result.ok) {
              setMessage({ ok: true, text: t("roleChanged") });
            } else {
              setSelected(previous);
              setMessage({ ok: false, text: errorMessage(t, result.code) });
            }
          });
        }}
      />
      <p role={message?.ok === false ? "alert" : "status"} className={message?.ok === false ? "text-sm text-danger-text" : "sr-only"}>
        {message?.text ?? ""}
      </p>
    </div>
  );
}

interface RemoveMemberProps {
  orgId: string;
  orgName: string;
  membershipId: string;
  name: string;
  isDisabled: boolean;
  remove: Action;
}

/** Remove with a confirmation that restates the consequence (03 §12). */
export function RemoveMember({ orgId, orgName, membershipId, name, isDisabled, remove }: RemoveMemberProps) {
  const t = useTranslations("Members");
  const tc = useTranslations("Common");
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <>
      <button
        type="button"
        className={buttonClasses("danger-ghost", "sm")}
        aria-label={t("removeLabel", { name })}
        disabled={isDisabled || !online}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {t("remove")}
      </button>
      <AppDialog title={t("removeTitle", { name })} closeLabel={tc("close")} isOpen={open} onOpenChange={setOpen} size="sm" role="alertdialog">
        <div className="flex flex-col gap-4">
          <p className="text-base text-fg-muted">{t("removeBody", { name, org: orgName })}</p>
          {error === null ? null : (
            <p role="alert" className="text-sm text-danger-text">
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <button type="button" className={buttonClasses("ghost", "md")} onClick={() => setOpen(false)}>
              {tc("cancel")}
            </button>
            <button
              type="button"
              className={buttonClasses("danger", "md")}
              aria-busy={pending}
              onClick={() => {
                if (pending) {
                  return;
                }
                startTransition(async () => {
                  const result = await remove(orgId, { membershipId });
                  if (result.ok) {
                    setOpen(false);
                  } else {
                    setError(errorMessage(t, result.code));
                  }
                });
              }}
            >
              {t("removeConfirm")}
            </button>
          </div>
        </div>
      </AppDialog>
    </>
  );
}

interface RevokeInvitationProps {
  orgId: string;
  invitationId: string;
  isDisabled: boolean;
  revoke: (orgId: string, input: unknown) => Promise<Result<null>>;
}

export function RevokeInvitation({ orgId, invitationId, isDisabled, revoke }: RevokeInvitationProps) {
  const t = useTranslations("Members");
  const online = useOnline();
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState("");
  return (
    <>
      <button
        type="button"
        className={buttonClasses("ghost", "sm")}
        aria-busy={pending}
        disabled={isDisabled || !online}
        onClick={() =>
          startTransition(async () => {
            const result = await revoke(orgId, { invitationId });
            setStatus(result.ok ? t("revoked") : t("actionFailed"));
          })
        }
      >
        {t("revoke")}
      </button>
      <span role="status" className="sr-only">
        {status}
      </span>
    </>
  );
}
