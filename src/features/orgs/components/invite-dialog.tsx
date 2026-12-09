"use client";

import { Check, CircleAlert, Copy, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { AppDialog } from "@/shared/ui/dialog";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, ICON, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import { INVITATION_LABEL_MAX } from "../schemas";
import type { AdvisorOptionDto } from "../server/members";

const NEW_ADVISOR = "__new";
/** How long the copy button says "Copied" (04 §11.1). */
const COPIED_MS = 2_000;

type Role = "manager" | "advisor";
type CopyState = "idle" | "copied" | "manual";

interface InviteDialogProps {
  orgId: string;
  advisors: AdvisorOptionDto[];
  isDisabled: boolean;
  create: (orgId: string, input: unknown) => Promise<Result<{ url: string }>>;
}

/** Selects the text of an element, so a refused clipboard leaves the link ready for ⌘C / Ctrl+C. */
function selectText(element: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * Invitation (04-screens §11.1): role (advisor by default, the least
 * privileged), the advisor identity for advisors, then the link — shown once,
 * readable in full, with copying as the primary action. Kmen sends no e-mail.
 */
export function InviteDialog({ orgId, advisors, isDisabled, create }: InviteDialogProps) {
  const t = useTranslations("Members");
  const tc = useTranslations("Common");
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>("advisor");
  const [advisor, setAdvisor] = useState<string>(advisors[0]?.id ?? NEW_ADVISOR);
  const [newName, setNewName] = useState("");
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [copy, setCopy] = useState<CopyState>("idle");
  const [failed, setFailed] = useState(false);
  const [nameMissing, setNameMissing] = useState(false);
  const [pending, startTransition] = useTransition();
  const copyButton = useRef<HTMLButtonElement>(null);
  const linkBlock = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (url !== null) {
      copyButton.current?.focus();
    }
  }, [url]);

  useEffect(() => {
    if (copy !== "copied") {
      return undefined;
    }
    const timer = window.setTimeout(() => setCopy("idle"), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copy]);

  function reset(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setRole("advisor");
      setAdvisor(advisors[0]?.id ?? NEW_ADVISOR);
      setNewName("");
      setLabel("");
      setUrl(null);
      setCopy("idle");
      setFailed(false);
      setNameMissing(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    const isNew = role === "advisor" && advisor === NEW_ADVISOR;
    if (isNew && newName.trim() === "") {
      setNameMissing(true);
      return;
    }
    const identity = role === "manager" ? {} : isNew ? { newAdvisorName: newName.trim() } : { advisorId: advisor };
    const input = { role, ...identity, label };
    startTransition(async () => {
      const result = await create(orgId, input);
      setFailed(!result.ok);
      if (result.ok) {
        setUrl(result.value.url);
      }
    });
  }

  function copyLink(link: string) {
    navigator.clipboard.writeText(link).then(
      () => setCopy("copied"),
      () => {
        setCopy("manual");
        if (linkBlock.current !== null) {
          selectText(linkBlock.current);
        }
      },
    );
  }

  return (
    <>
      <button type="button" className={buttonClasses("primary", "md")} disabled={isDisabled || !online} onClick={() => reset(true)}>
        <UserPlus size={16} {...ICON} className="shrink-0" />
        {t("invite")}
      </button>
      <AppDialog title={url === null ? t("inviteTitle") : t("inviteLinkReady")} closeLabel={tc("close")} isOpen={open} onOpenChange={reset}>
        {url === null ? (
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            {failed ? (
              <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-fg">
                {t("inviteFailed")}
              </p>
            ) : null}
            <SelectField
              label={t("inviteRole")}
              autoFocus
              options={[
                { id: "advisor", label: t("roleNames.advisor") },
                { id: "manager", label: t("roleNames.manager") },
              ]}
              selectedKey={role}
              onSelectionChange={(key) => setRole(key === "manager" ? "manager" : "advisor")}
            />
            {role === "advisor" ? (
              <SelectField
                label={t("inviteAdvisor")}
                description={t("inviteAdvisorDescription")}
                options={[...advisors.map((option) => ({ id: option.id, label: option.displayName })), { id: NEW_ADVISOR, label: t("inviteNewAdvisor") }]}
                selectedKey={advisor}
                onSelectionChange={setAdvisor}
              />
            ) : null}
            {role === "advisor" && advisor === NEW_ADVISOR ? (
              <div className="flex flex-col gap-1">
                <label htmlFor="new-advisor" className={LABEL_CLASSES}>
                  {t("inviteNewAdvisorName")}
                </label>
                <input
                  id="new-advisor"
                  className={INPUT_CLASSES}
                  value={newName}
                  maxLength={120}
                  autoComplete="off"
                  aria-invalid={nameMissing ? true : undefined}
                  aria-describedby={nameMissing ? "new-advisor-error" : undefined}
                  onChange={(event) => {
                    setNewName(event.target.value);
                    setNameMissing(false);
                  }}
                />
                {nameMissing ? (
                  <p id="new-advisor-error" className={FIELD_ERROR_CLASSES}>
                    <CircleAlert size={12} {...ICON} className="mt-0.75 shrink-0" />
                    <span>{t("inviteAdvisorNameMissing")}</span>
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-col gap-1">
              <label htmlFor="invite-label" className={LABEL_CLASSES}>
                {t("inviteLabel")} <span className="font-normal text-fg-subtle">({tc("optional")})</span>
              </label>
              <input
                id="invite-label"
                className={INPUT_CLASSES}
                value={label}
                maxLength={INVITATION_LABEL_MAX}
                autoComplete="off"
                aria-describedby="invite-label-description"
                onChange={(event) => setLabel(event.target.value)}
              />
              <p id="invite-label-description" className={DESCRIPTION_CLASSES}>
                {t("inviteLabelDescription")}
              </p>
            </div>
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <button type="button" className={buttonClasses("ghost", "md")} onClick={() => reset(false)}>
                {tc("cancel")}
              </button>
              <button type="submit" className={buttonClasses("primary", "md")} aria-busy={pending} disabled={!online}>
                {t("inviteCreate")}
              </button>
            </div>
            <p role="status" className="sr-only">
              {pending ? t("inviteCreating") : ""}
            </p>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <p className={LABEL_CLASSES}>{t("inviteLinkLabel")}</p>
              <p
                ref={linkBlock}
                data-testid="invite-link"
                className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-sm break-all text-fg select-all"
              >
                {url}
              </p>
              {copy === "manual" ? (
                <p role="alert" className="text-sm text-fg">
                  {t("copyFailed")}
                </p>
              ) : null}
              <p className={DESCRIPTION_CLASSES}>{t("inviteLinkNote")}</p>
            </div>
            <div className="flex flex-col gap-2 md:flex-row-reverse md:justify-start">
              <button ref={copyButton} type="button" className={`${buttonClasses("primary", "md")} w-full md:w-auto`} onClick={() => copyLink(url)}>
                {copy === "copied" ? <Check size={16} {...ICON} className="shrink-0" /> : <Copy size={16} {...ICON} className="shrink-0" />}
                {copy === "copied" ? t("copied") : t("copyLink")}
              </button>
              <button type="button" className={`${buttonClasses("secondary", "md")} w-full md:w-auto`} onClick={() => reset(false)}>
                {t("done")}
              </button>
            </div>
            <p role="status" className="sr-only">
              {copy === "copied" ? t("copied") : ""}
            </p>
          </div>
        )}
      </AppDialog>
    </>
  );
}
