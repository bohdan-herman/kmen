"use client";

import { Copy, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { AppDialog } from "@/shared/ui/dialog";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, ICON, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import type { AdvisorOptionDto } from "../server/members";

const NEW_ADVISOR = "__new";

interface InviteDialogProps {
  orgId: string;
  orgName: string;
  advisors: AdvisorOptionDto[];
  isDisabled: boolean;
  create: (orgId: string, input: unknown) => Promise<Result<{ url: string }>>;
}

/**
 * Invitation (04-screens §11): role, and for advisors their commission
 * identity; the link is shown once with a copy button — Kmen sends no e-mail.
 */
export function InviteDialog({ orgId, orgName, advisors, isDisabled, create }: InviteDialogProps) {
  const t = useTranslations("Members");
  const tc = useTranslations("Common");
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<"manager" | "advisor">("manager");
  const [advisor, setAdvisor] = useState<string>(advisors[0]?.id ?? NEW_ADVISOR);
  const [newName, setNewName] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [nameMissing, setNameMissing] = useState(false);
  const [pending, startTransition] = useTransition();

  function reset(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setRole("manager");
      setAdvisor(advisors[0]?.id ?? NEW_ADVISOR);
      setNewName("");
      setUrl(null);
      setCopied(false);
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
    const input =
      role === "manager" ? { role } : isNew ? { role, newAdvisorName: newName.trim() } : { role, advisorId: advisor };
    startTransition(async () => {
      const result = await create(orgId, input);
      setFailed(!result.ok);
      if (result.ok) {
        setUrl(result.value.url);
      }
    });
  }

  return (
    <>
      <button type="button" className={buttonClasses("primary", "md")} disabled={isDisabled || !online} onClick={() => reset(true)}>
        <UserPlus size={16} {...ICON} />
        {t("invite")}
      </button>
      <AppDialog title={url === null ? t("inviteTitle", { org: orgName }) : t("inviteLinkReady")} closeLabel={tc("close")} isOpen={open} onOpenChange={reset}>
        {url === null ? (
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            {failed ? (
              <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-fg">
                {t("inviteFailed")}
              </p>
            ) : null}
            <SelectField
              label={t("inviteRole")}
              options={[
                { id: "manager", label: t("roleNames.manager") },
                { id: "advisor", label: t("roleNames.advisor") },
              ]}
              selectedKey={role}
              onSelectionChange={(key) => setRole(key === "advisor" ? "advisor" : "manager")}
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
                    {t("inviteNewAdvisorName")}
                  </p>
                ) : null}
              </div>
            ) : null}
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
              <label htmlFor="invite-link" className={LABEL_CLASSES}>
                {t("inviteLinkLabel")}
              </label>
              <div className="flex gap-2">
                <input id="invite-link" readOnly value={url} className={`${INPUT_CLASSES} font-mono`} onFocus={(event) => event.target.select()} />
                <button
                  type="button"
                  className={buttonClasses("secondary", "md")}
                  onClick={() => {
                    void navigator.clipboard.writeText(url).then(() => setCopied(true));
                  }}
                >
                  <Copy size={16} {...ICON} />
                  {copied ? t("copied") : t("copyLink")}
                </button>
              </div>
              <p className={DESCRIPTION_CLASSES}>{t("inviteLinkNote")}</p>
            </div>
            <p role="status" className="sr-only">
              {copied ? t("copied") : ""}
            </p>
            <div className="flex justify-end">
              <button type="button" className={buttonClasses("primary", "md")} onClick={() => reset(false)}>
                {t("done")}
              </button>
            </div>
          </div>
        )}
      </AppDialog>
    </>
  );
}
