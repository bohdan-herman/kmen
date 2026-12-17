"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useEffect, useId, useState } from "react";
import { Button } from "react-aria-components";

import { formatCount } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, ICON, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import { createInsurerAction, updateInsurerAction } from "../server/actions";
import type { InsurerDto } from "../server/insurers";

/**
 * Settings › Insurers (04-screens §11): code, name, statement day, active,
 * with create and edit in a dialog. A duplicate code is shown on the field.
 */
export function InsurersTable({ orgId, insurers, startWithCreate }: { orgId: string; insurers: InsurerDto[]; startWithCreate: boolean }) {
  const t = useTranslations("Insurers");
  const locale = useLocale();
  const [editing, setEditing] = useState<InsurerDto | "new" | null>(startWithCreate ? "new" : null);
  const [saved, setSaved] = useState("");
  useEffect(() => {
    if (saved === "") {
      return undefined;
    }
    const timer = window.setTimeout(() => setSaved(""), 6_000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="max-w-prose text-sm text-fg-muted">{t("lead")}</p>
        </div>
        <Button onPress={() => setEditing("new")} className={buttonClasses("primary")}>
          {t("add")}
        </Button>
      </div>
      <p role="status" className={saved === "" ? "sr-only" : "flex items-center gap-1.5 text-sm text-success-text"}>
        {saved === "" ? null : <Check size={16} {...ICON} />}
        {saved}
      </p>
      {insurers.length === 0 ? (
        <p className="max-w-prose text-base text-fg-muted">{t("empty")}</p>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-base">
            <thead>
              <tr className="h-(--k-row-compact) text-xs text-fg-subtle">
                <th scope="col" className="border-b border-line bg-sunken px-2 text-left font-medium">
                  {t("columns.code")}
                </th>
                <th scope="col" className="border-b border-line bg-sunken px-2 text-left font-medium">
                  {t("columns.name")}
                </th>
                <th scope="col" className="border-b border-line bg-sunken px-2 text-right font-medium">
                  {t("columns.day")}
                </th>
                <th scope="col" className="hidden border-b border-line bg-sunken px-2 text-right font-medium md:table-cell">
                  {t("columns.policies")}
                </th>
                <th scope="col" className="border-b border-line bg-sunken px-2 text-left font-medium">
                  {t("columns.active")}
                </th>
                <th scope="col" className="border-b border-line bg-sunken px-2">
                  <span className="sr-only">{t("form.titleEdit")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {insurers.map((insurer) => (
                <tr key={insurer.id} className={`h-(--k-row-comfortable) ${insurer.active ? "" : "text-fg-muted"}`}>
                  <td className="border-b border-line px-2 font-mono">{insurer.shortCode}</td>
                  <td className="border-b border-line px-2">{insurer.name}</td>
                  <td className="border-b border-line px-2 text-right tabular-nums">{insurer.statementDayOfMonth}.</td>
                  <td className="hidden border-b border-line px-2 text-right tabular-nums md:table-cell">{formatCount(insurer.policyCount, locale)}</td>
                  <td className="border-b border-line px-2">{insurer.active ? t("active") : t("inactive")}</td>
                  <td className="border-b border-line px-2 text-right">
                    <Button onPress={() => setEditing(insurer)} className={buttonClasses("ghost", "sm")}>
                      {t("edit", { name: insurer.shortCode })}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing === null ? null : (
        <InsurerDialog
          orgId={orgId}
          insurer={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setSaved(t("form.saved"));
          }}
        />
      )}
    </div>
  );
}

function InsurerDialog({ orgId, insurer, onClose, onSaved }: { orgId: string; insurer: InsurerDto | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("Insurers");
  const tc = useTranslations("Common");
  const router = useRouter();
  const online = useOnline();
  const uid = useId();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [failed, setFailed] = useState(false);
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
    const fields = {
      name: String(data.get("name") ?? ""),
      shortCode: String(data.get("shortCode") ?? ""),
      statementDayOfMonth: Number(data.get("statementDay") ?? ""),
      active: data.get("active") === "on",
    };
    setSaving(true);
    setFailed(false);
    const result = await (insurer === null ? createInsurerAction(orgId, fields) : updateInsurerAction(orgId, { id: insurer.id, ...fields })).catch(() => null);
    setSaving(false);
    if (result?.ok === true) {
      router.refresh();
      onSaved();
      return;
    }
    const fieldErrors = Object.fromEntries(Object.entries(result?.fieldErrors ?? {}).map(([key, codes]) => [key, codes ?? []]));
    setErrors(fieldErrors);
    setFailed(Object.keys(fieldErrors).length === 0);
  };

  const input = (name: "name" | "shortCode" | "statementDay", label: string, props: { defaultValue: string | number; maxLength?: number; type?: string; min?: number; max?: number; hint?: string }) => {
    const field = name === "statementDay" ? "statementDayOfMonth" : name;
    const error = errorText(field);
    const inputId = `${uid}-${name}`;
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className={LABEL_CLASSES}>
          {label}
        </label>
        <input
          id={inputId}
          name={name}
          required
          type={props.type ?? "text"}
          defaultValue={props.defaultValue}
          maxLength={props.maxLength}
          min={props.min}
          max={props.max}
          aria-invalid={error === null ? undefined : true}
          aria-describedby={[props.hint === undefined ? null : `${inputId}-hint`, error === null ? null : `${inputId}-error`].filter(Boolean).join(" ") || undefined}
          className={`${INPUT_CLASSES} ${name === "shortCode" ? "w-24 font-mono uppercase" : ""}`}
        />
        {props.hint === undefined ? null : (
          <p id={`${inputId}-hint`} className={DESCRIPTION_CLASSES}>
            {props.hint}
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
    <AppDialog title={insurer === null ? t("form.titleNew") : t("form.titleEdit")} closeLabel={tc("close")} isOpen onOpenChange={(open) => (open ? undefined : onClose())}>
      <form method="post" noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4">
        {failed ? (
          <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger-text">
            {t("form.failed")}
          </p>
        ) : null}
        {input("name", t("form.name"), { defaultValue: insurer?.name ?? "", maxLength: 120 })}
        {input("shortCode", t("form.shortCode"), { defaultValue: insurer?.shortCode ?? "", maxLength: 3, hint: t("form.shortCodeHint") })}
        {input("statementDay", t("form.statementDay"), { defaultValue: insurer?.statementDayOfMonth ?? 10, type: "number", min: 1, max: 28, hint: t("form.statementDayHint") })}
        <label className="flex items-center gap-2 text-base">
          <input type="checkbox" name="active" defaultChecked={insurer?.active ?? true} className="size-4 accent-(--k-accent)" />
          {t("form.active")}
        </label>
        <div className="flex justify-end gap-2">
          <Button onPress={onClose} className={buttonClasses("ghost")}>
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
