"use client";

import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState, useTransition } from "react";
import { Button, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";

import type { MemberRole } from "@/server/db/generated/enums";
import type { ErrorCode, Result } from "@/server/errors";
import { AppDialog } from "@/shared/ui/dialog";
import { ITEM, POPOVER } from "@/shared/ui/menu";
import { buttonClasses, ICON } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import { STATUS_MS, useSectionStatus } from "./section-status";

type Action = (orgId: string, input: unknown) => Promise<Result<null>>;

/** A person's name in a sentence: medium weight, and on one line when short (M1 review n2). */
function keepTogether(name: string) {
  return function Person(chunks: ReactNode) {
    return <span className={name.length < 40 ? "font-medium whitespace-nowrap text-fg" : "font-medium text-fg"}>{chunks}</span>;
  };
}

function errorMessage(t: ReturnType<typeof useTranslations<"Members">>, code: ErrorCode): string {
  if (code === "LAST_OWNER") {
    return t("lastOwner");
  }
  if (code === "VALIDATION") {
    return t("advisorNeedsIdentity");
  }
  return t("actionFailed");
}

interface RoleMenuProps {
  orgId: string;
  membershipId: string;
  name: string;
  role: MemberRole;
  hasAdvisorIdentity: boolean;
  isDisabled: boolean;
  updateRole: Action;
}

type RoleStatus = { kind: "changed"; role: MemberRole; previous: MemberRole } | { kind: "error"; text: string } | null;

const TRIGGER =
  "flex h-(--k-control-sm) w-full min-w-0 items-center justify-between gap-2 rounded-md border border-control bg-raised px-3 " +
  "text-left text-sm text-fg hover:border-fg-subtle data-pressed:bg-pressed data-disabled:text-fg-disabled";

/**
 * Changes a member's role (04 §11.1): the list has to be opened — a menu, so a
 * letter typed on the closed trigger changes nothing; making someone an owner
 * asks first; every change shows its result next to the control with Undo.
 */
export function RoleMenu({ orgId, membershipId, name, role, hasAdvisorIdentity, isDisabled, updateRole }: RoleMenuProps) {
  const t = useTranslations("Members");
  const tc = useTranslations("Common");
  const online = useOnline();
  const [current, setCurrent] = useState<MemberRole>(role);
  const [status, setStatus] = useState<RoleStatus>(null);
  const [confirmOwner, setConfirmOwner] = useState(false);
  const [pending, startTransition] = useTransition();
  const roles: MemberRole[] = hasAdvisorIdentity ? ["owner", "manager", "advisor"] : ["owner", "manager"];

  useEffect(() => {
    if (status?.kind !== "changed") {
      return undefined;
    }
    const timer = window.setTimeout(() => setStatus(null), STATUS_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  function apply(next: MemberRole, previous: MemberRole, undoable: boolean) {
    setCurrent(next);
    setStatus(null);
    startTransition(async () => {
      const result = await updateRole(orgId, { membershipId, role: next });
      if (result.ok) {
        setStatus(undoable ? { kind: "changed", role: next, previous } : null);
      } else {
        setCurrent(previous);
        setStatus({ kind: "error", text: errorMessage(t, result.code) });
      }
    });
  }

  function choose(next: MemberRole) {
    if (next === current) {
      return;
    }
    if (next === "owner") {
      setConfirmOwner(true);
      return;
    }
    apply(next, current, true);
  }

  return (
    <div className="flex flex-col gap-1">
      <MenuTrigger>
        <Button className={TRIGGER} isDisabled={isDisabled || pending || !online}>
          <span className="truncate">
            <span className="sr-only">{t("roleLabel", { name })}: </span>
            {t(`roleNames.${current}`)}
          </span>
          <ChevronsUpDown size={16} {...ICON} className="shrink-0 text-fg-subtle" />
        </Button>
        <Popover placement="bottom start" offset={4} className={POPOVER}>
          <Menu
            aria-label={t("roleLabel", { name })}
            selectionMode="single"
            selectedKeys={[current]}
            onAction={(key) => choose(String(key) as MemberRole)}
            className="flex flex-col outline-none"
          >
            {roles.map((value) => (
              <MenuItem key={value} id={value} textValue={t(`roleNames.${value}`)} className={ITEM}>
                {({ isSelected }) => (
                  <>
                    <span className="flex w-4 shrink-0 justify-center">{isSelected ? <Check size={16} {...ICON} /> : null}</span>
                    {t(`roleNames.${value}`)}
                  </>
                )}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      </MenuTrigger>
      <div role="status" aria-live="polite" className={status?.kind === "changed" ? "flex items-center gap-2 text-sm text-success-text" : "sr-only"}>
        {status?.kind === "changed" ? (
          <>
            <span>{t("roleChangedTo", { role: t(`roleNames.${status.role}`) })}</span>
            <button type="button" className={buttonClasses("link")} onClick={() => apply(status.previous, status.role, false)}>
              {t("undo")}
            </button>
          </>
        ) : null}
      </div>
      {status?.kind === "error" ? (
        <p role="alert" className="text-sm text-danger-text">
          {status.text}
        </p>
      ) : null}
      <AppDialog title={t("ownerConfirmTitle")} closeLabel={tc("close")} isOpen={confirmOwner} onOpenChange={setConfirmOwner} size="sm" role="alertdialog">
        <div className="flex flex-col gap-4">
          <p className="text-base text-fg-muted">{t.rich("ownerConfirmBody", { name, person: keepTogether(name) })}</p>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <button type="button" className={buttonClasses("ghost", "md")} onClick={() => setConfirmOwner(false)}>
              {tc("cancel")}
            </button>
            <button
              type="button"
              className={buttonClasses("primary", "md")}
              onClick={() => {
                setConfirmOwner(false);
                apply("owner", current, true);
              }}
            >
              {t("ownerConfirmAction")}
            </button>
          </div>
        </div>
      </AppDialog>
    </div>
  );
}

interface RemoveMemberProps {
  orgId: string;
  membershipId: string;
  name: string;
  isDisabled: boolean;
  remove: Action;
}

/** Remove with a confirmation that restates the consequence (03 §12). */
export function RemoveMember({ orgId, membershipId, name, isDisabled, remove }: RemoveMemberProps) {
  const t = useTranslations("Members");
  const showStatus = useSectionStatus();
  const tc = useTranslations("Common");
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <>
      <button
        type="button"
        className={`${buttonClasses("ghost", "sm")} text-fg-muted`}
        aria-label={t("removeLabel", { name })}
        disabled={isDisabled || !online}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {t("remove")}
      </button>
      <AppDialog title={t("removeTitle")} closeLabel={tc("close")} isOpen={open} onOpenChange={setOpen} size="sm" role="alertdialog">
        <div className="flex flex-col gap-4">
          <p className="text-base text-fg-muted">{t.rich("removeBody", { name, person: keepTogether(name) })}</p>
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
                    showStatus(t("removed", { name }));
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
  /** How the row names the invitation, repeated in the success line. */
  label: string;
  isDisabled: boolean;
  revoke: (orgId: string, input: unknown) => Promise<Result<null>>;
}

export function RevokeInvitation({ orgId, invitationId, label, isDisabled, revoke }: RevokeInvitationProps) {
  const t = useTranslations("Members");
  const online = useOnline();
  const showStatus = useSectionStatus();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`${buttonClasses("ghost", "sm")} text-fg-muted`}
        aria-busy={pending}
        disabled={isDisabled || !online}
        onClick={() =>
          startTransition(async () => {
            const result = await revoke(orgId, { invitationId });
            setFailed(!result.ok);
            if (result.ok) {
              showStatus(t("revoked", { label }));
            }
          })
        }
      >
        {t("revoke")}
      </button>
      {failed ? (
        <span role="alert" className="text-sm text-danger-text">
          {t("actionFailed")}
        </span>
      ) : null}
    </>
  );
}
