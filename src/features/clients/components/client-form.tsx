"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";
import { Button } from "react-aria-components";

import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import { CLIENT_KINDS, CLIENT_NAME_MAX, type ClientKind } from "../schemas";
import { createClientAction, updateClientAction } from "../server/actions";

export interface ClientFormValues {
  id: string;
  version: number;
  kind: ClientKind;
  name: string;
  ico: string | null;
  email: string | null;
  phone: string | null;
  advisorId: string;
}

/**
 * Create or edit a client in a dialog (04-screens §8): person or company,
 * IČO checked with the mod-11 checksum, e-mail and phone optional. Advisors
 * keep clients in their own book only.
 */
export function ClientFormDialog({
  orgId,
  advisors,
  client,
  isOpen,
  onOpenChange,
  onSaved,
}: {
  orgId: string;
  advisors: { id: string; name: string }[];
  client?: ClientFormValues;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (text: string) => void;
}) {
  const t = useTranslations("Clients");
  const tc = useTranslations("Common");
  const router = useRouter();
  const online = useOnline();
  const uid = useId();
  const [kind, setKind] = useState<ClientKind>(client?.kind ?? "person");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const errorText = (field: string): string | null => {
    const code = errors[field]?.[0];
    if (code === undefined) {
      return null;
    }
    const key = `errors.${code}` as "errors.invalid";
    return t.has(key) ? t(key) : t("errors.invalid");
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    const fields = { kind, displayName: text("displayName"), ico: kind === "company" ? text("ico") : "", email: text("email"), phone: text("phone") };
    const advisorId = text("advisorId");
    setSaving(true);
    setFormError(null);
    const result = await (client === undefined
      ? createClientAction(orgId, { advisorId, client: fields })
      : updateClientAction(orgId, { id: client.id, version: client.version, advisorId, client: fields })
    ).catch(() => null);
    setSaving(false);
    if (result?.ok === true) {
      setErrors({});
      onOpenChange(false);
      onSaved(t("form.saved"));
      router.refresh();
      return;
    }
    const fieldErrors = Object.fromEntries(Object.entries(result?.fieldErrors ?? {}).map(([key, codes]) => [key.replace(/^client\./, ""), codes ?? []]));
    setErrors(fieldErrors);
    setFormError(result?.code === "VERSION_CONFLICT" ? t("form.versionConflict") : Object.keys(fieldErrors).length > 0 ? null : t("form.failed"));
  };

  const field = (name: "displayName" | "ico" | "email" | "phone", options: { type?: string; maxLength: number; inputMode?: "numeric"; hint?: string }) => {
    const inputId = `${uid}-${name}`;
    const error = errorText(name);
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className={LABEL_CLASSES}>
          {t(`form.${name}`)}
        </label>
        <input
          id={inputId}
          name={name}
          type={options.type ?? "text"}
          inputMode={options.inputMode}
          maxLength={options.maxLength}
          defaultValue={name === "displayName" ? client?.name : (client?.[name] ?? "")}
          aria-invalid={error === null ? undefined : true}
          aria-describedby={[options.hint === undefined ? null : `${inputId}-hint`, error === null ? null : `${inputId}-error`].filter(Boolean).join(" ") || undefined}
          className={INPUT_CLASSES}
        />
        {options.hint === undefined ? null : (
          <p id={`${inputId}-hint`} className={DESCRIPTION_CLASSES}>
            {options.hint}
          </p>
        )}
        {error === null ? null : (
          <p id={`${inputId}-error`} className={FIELD_ERROR_CLASSES}>
            {error}
          </p>
        )}
      </div>
    );
  };

  return (
    <AppDialog title={client === undefined ? t("form.titleNew") : t("form.titleEdit")} closeLabel={tc("close")} isOpen={isOpen} onOpenChange={onOpenChange}>
      <form method="post" noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4">
        {formError === null ? null : (
          <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger-text">
            {formError}
          </p>
        )}
        <div role="radiogroup" aria-label={t("form.kind")} className="flex gap-4">
          {CLIENT_KINDS.map((value) => (
            <label key={value} className="flex items-center gap-2 text-base">
              <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} className="size-4 accent-(--k-accent)" />
              {t(`kinds.${value}`)}
            </label>
          ))}
        </div>
        {field("displayName", { maxLength: CLIENT_NAME_MAX, hint: kind === "person" ? t("form.displayNameHint") : undefined })}
        {kind === "company" ? field("ico", { maxLength: 8, inputMode: "numeric" }) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          {field("email", { type: "email", maxLength: 254 })}
          {field("phone", { type: "tel", maxLength: 30 })}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${uid}-advisor`} className={LABEL_CLASSES}>
            {t("form.advisor")}
          </label>
          <select id={`${uid}-advisor`} name="advisorId" defaultValue={client?.advisorId ?? advisors[0]?.id ?? ""} className={INPUT_CLASSES}>
            {advisors.map((advisor) => (
              <option key={advisor.id} value={advisor.id}>
                {advisor.name}
              </option>
            ))}
          </select>
          {errorText("advisorId") === null ? null : <p className={FIELD_ERROR_CLASSES}>{errorText("advisorId")}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button onPress={() => onOpenChange(false)} className={buttonClasses("ghost")}>
            {tc("cancel")}
          </Button>
          <button type="submit" disabled={!online || saving} aria-busy={saving || undefined} className={buttonClasses("primary")}>
            {saving ? t("form.saving") : t("form.save")}
          </button>
        </div>
      </form>
    </AppDialog>
  );
}
