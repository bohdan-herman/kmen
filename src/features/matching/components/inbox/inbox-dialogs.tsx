"use client";

import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { formatCount } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { SelectField } from "@/shared/ui/select";
import { shortInsurerName } from "@/shared/insurer-name";
import { buttonClasses, DESCRIPTION_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";

import { ruleSentence } from "../../explain";
import { MAX_NOTE, type Resolution, RESOLUTIONS } from "../../schemas";
import type { PolicyOptionDto } from "../../server/decisions";
import type { FilterOption } from "../../server/inbox";
import type { ListGroup } from "./inbox-model";

/**
 * The inbox's dialogs: rule preview (US-23), resolution with an optional
 * note, assignment, snooze quick choices, manual match with a policy
 * search, and the shortcut sheet. Each one only collects the decision; the
 * screen runs it optimistically.
 */

interface Closable {
  onClose: () => void;
}

function Footer({ onClose, submitLabel, disabled = false }: Closable & { submitLabel: string; disabled?: boolean }) {
  const t = useTranslations("Inbox");
  return (
    <div className="mt-6 flex justify-end gap-2">
      <button type="button" onClick={onClose} className={buttonClasses("secondary")}>
        {t("cancel")}
      </button>
      <button type="submit" disabled={disabled} className={buttonClasses("primary")}>
        {submitLabel}
      </button>
    </div>
  );
}

export function RuleDialog({ entry, onConfirm, onClose }: Closable & { entry: ListGroup; onConfirm: () => void }) {
  const t = useTranslations("Inbox");
  const tl = useTranslations("Lines");
  const rules = entry.group.rule?.rules ?? [];
  return (
    <AppDialog title={t("ruleDialog.title")} closeLabel={t("close")} isOpen onOpenChange={(open) => (open ? undefined : onClose())} size="sm" role="alertdialog">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm();
        }}
      >
        <ol className="list-decimal pl-5 text-md">
          {rules.map((rule, index) => (
            <li key={`${rule.op}-${index}`}>{tl(ruleSentence(rule).key, ruleSentence(rule).values)}</li>
          ))}
        </ol>
        <p className="mt-3 text-base text-fg">{t("ruleDialog.preview", { count: entry.group.count, insurer: shortInsurerName(entry.group.insurerName ?? "") })}</p>
        <Footer onClose={onClose} submitLabel={t("ruleDialog.confirm")} />
      </form>
    </AppDialog>
  );
}

/**
 * The `e` menu: digits pick a resolution at once (`1` matches by hand when
 * the item is one statement line, `2`–`5` the resolutions in order);
 * otherwise choose, add a note and save.
 */
export function ResolveDialog({
  count,
  initial,
  manual,
  onManual,
  onConfirm,
  onClose,
}: Closable & { count: number; initial: Resolution; manual: boolean; onManual: () => void; onConfirm: (resolution: Resolution, note: string) => void }) {
  const t = useTranslations("Inbox");
  const [resolution, setResolution] = useState<Resolution>(initial);
  return (
    <AppDialog title={t("resolveDialog.title", { count })} closeLabel={t("close")} isOpen onOpenChange={(open) => (open ? undefined : onClose())}>
      <form
        onKeyDown={(event) => {
          if (event.target instanceof HTMLTextAreaElement || !/^[1-5]$/.test(event.key)) {
            return;
          }
          event.preventDefault();
          const digit = Number(event.key);
          if (digit === 1) {
            if (manual) {
              onManual();
            }
            return;
          }
          const picked = RESOLUTIONS[digit - 2];
          if (picked !== undefined) {
            onConfirm(picked, "");
          }
        }}
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const note = new FormData(event.currentTarget).get("note");
          onConfirm(resolution, typeof note === "string" ? note : "");
        }}
        className="flex flex-col gap-4"
      >
        {manual ? (
          <button type="button" onClick={onManual} className={`${buttonClasses("secondary")} justify-start`}>
            1  {t("matchManual")}
          </button>
        ) : null}
        <SelectField
          label={t("resolveDialog.resolution")}
          options={RESOLUTIONS.map((value, index) => ({ id: value, label: `${index + 2}  ${t(`resolutions.${value}`)}` }))}
          selectedKey={resolution}
          onSelectionChange={(key) => setResolution(RESOLUTIONS.find((value) => value === key) ?? initial)}
          autoFocus
        />
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_CLASSES}>{t("resolveDialog.note")}</span>
          <textarea name="note" maxLength={MAX_NOTE} rows={3} className={`${INPUT_CLASSES} h-auto py-2`} />
        </label>
        <Footer onClose={onClose} submitLabel={t("resolveDialog.save")} />
      </form>
    </AppDialog>
  );
}

export function AssignDialog({ count, people, onConfirm, onClose }: Closable & { count: number; people: FilterOption[]; onConfirm: (assigneeId: string | null) => void }) {
  const t = useTranslations("Inbox");
  const [assignee, setAssignee] = useState<string>(people[0]?.id ?? "none");
  return (
    <AppDialog title={t("assignDialog.title", { count })} closeLabel={t("close")} isOpen onOpenChange={(open) => (open ? undefined : onClose())} size="sm">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm(assignee === "none" ? null : assignee);
        }}
      >
        <SelectField
          label={t("assignDialog.person")}
          options={[...people.map((person) => ({ id: person.id, label: person.label })), { id: "none", label: t("assignDialog.nobody") }]}
          selectedKey={assignee}
          onSelectionChange={setAssignee}
          autoFocus
        />
        <Footer onClose={onClose} submitLabel={t("assign")} />
      </form>
    </AppDialog>
  );
}

function addDays(today: Date, days: number): string {
  const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days));
  return date.toISOString().slice(0, 10);
}

export function SnoozeDialog({ count, today, onConfirm, onClose }: Closable & { count: number; today: Date; onConfirm: (until: string | null) => void }) {
  const t = useTranslations("Inbox");
  const choices = [
    { label: t("snoozeDialog.tomorrow"), until: addDays(today, 1) },
    { label: t("snoozeDialog.week"), until: addDays(today, 7) },
    { label: t("snoozeDialog.month"), until: addDays(today, 30) },
  ];
  return (
    <AppDialog title={t("snoozeDialog.title", { count })} closeLabel={t("close")} isOpen onOpenChange={(open) => (open ? undefined : onClose())} size="sm">
      <div className="flex flex-col gap-2">
        {choices.map((choice, index) => (
          <button
            key={choice.until}
            type="button"
            // The dialog focuses its first choice (03 §12).
            autoFocus={index === 0}
            onClick={() => onConfirm(choice.until)}
            className={`${buttonClasses("secondary")} justify-start`}
          >
            {choice.label}
          </button>
        ))}
        <button type="button" onClick={() => onConfirm(null)} className={`${buttonClasses("ghost")} justify-start`}>
          {t("snoozeDialog.wake")}
        </button>
      </div>
    </AppDialog>
  );
}

export function ManualMatchDialog({
  search,
  onConfirm,
  onClose,
}: Closable & { search: (q: string) => Promise<Result<PolicyOptionDto[]>>; onConfirm: (policy: PolicyOptionDto) => void }) {
  const t = useTranslations("Inbox");
  const [options, setOptions] = useState<PolicyOptionDto[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <AppDialog title={t("manualDialog.title")} closeLabel={t("close")} isOpen onOpenChange={(open) => (open ? undefined : onClose())}>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const q = new FormData(event.currentTarget).get("q");
          if (typeof q !== "string" || q.trim().length < 2) {
            return;
          }
          startTransition(async () => {
            const result = await search(q.trim());
            setFailed(!result.ok);
            setOptions(result.ok ? result.value : []);
          });
        }}
        className="flex gap-2"
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className={LABEL_CLASSES}>{t("manualDialog.search")}</span>
          <input name="q" minLength={2} maxLength={60} autoComplete="off" className={INPUT_CLASSES} />
        </label>
        <button type="submit" aria-busy={pending} className={`${buttonClasses("secondary")} self-end`}>
          {t("manualDialog.find")}
        </button>
      </form>
      <div aria-live="polite" className="mt-4">
        {failed ? <p className="text-sm text-danger-text">{t("toasts.error")}</p> : null}
        {options !== null && options.length === 0 && !failed ? <p className={DESCRIPTION_CLASSES}>{t("manualDialog.empty")}</p> : null}
        {options === null || options.length === 0 ? null : (
          <ul className="flex flex-col divide-y divide-line">
            {options.map((option) => (
              <li key={option.policyId} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-base">{option.number}</span>
                  <span className="block truncate text-sm text-fg-muted">
                    {option.clientName} · {t(`products.${option.productLine}`)}
                  </span>
                </span>
                <button type="button" onClick={() => onConfirm(option)} className={buttonClasses("secondary", "sm")}>
                  {t("manualDialog.pick")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppDialog>
  );
}

const SHORTCUTS = [
  ["j / ↓, k / ↑", "next"],
  ["x / Space", "select"],
  ["Shift + j / k", "extend"],
  ["Shift + x", "selectGroup"],
  ["e, 1–5", "resolve"],
  ["c", "claim"],
  ["a", "assign"],
  ["s", "snooze"],
  ["r", "rule"],
  ["o / Enter", "open"],
  ["[ / ]", "groups"],
  ["/", "search"],
  ["u", "undo"],
  ["Esc", "escape"],
] as const;

export function HelpDialog({ onClose }: Closable) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  return (
    <AppDialog title={t("help.title")} closeLabel={t("close")} isOpen onOpenChange={(open) => (open ? undefined : onClose())}>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        {SHORTCUTS.map(([keys, action]) => (
          <div key={action} className="contents">
            <dt className="font-mono text-fg-muted">{keys}</dt>
            <dd className="text-fg">{t(`help.${action}`, { max: formatCount(1_000, locale) })}</dd>
          </div>
        ))}
      </dl>
    </AppDialog>
  );
}
