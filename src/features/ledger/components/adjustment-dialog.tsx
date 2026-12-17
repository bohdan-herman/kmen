"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { formatMonth } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { SelectField } from "@/shared/ui/select";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { toast } from "@/shared/ui/toast";
import { useOnline } from "@/shared/ui/use-online";

import { parseAmountInput } from "../payout";
import { MAX_REASON } from "../schemas";
import type { AdjustmentCreatedDto } from "../server/adjustments";

export interface AdjustmentDialogProps {
  orgId: string;
  periodId: string;
  advisors: { id: string; name: string }[];
  snapshots: { id: string; advisorId: string; month: string }[];
  create: (input: unknown) => Promise<Result<AdjustmentCreatedDto>>;
}

type FieldError = "amount" | "reason" | "advisor" | "reference" | "closed" | "failed";

const NONE = "none";

const FIELD_OF: readonly [string, FieldError][] = [
  ["amountMinor", "amount"],
  ["reason", "reason"],
  ["advisorId", "advisor"],
  ["referencesSnapshotId", "reference"],
];

function errorOf(code: string, fields: Partial<Record<string, string[]>>): FieldError {
  if (code === "PERIOD_CLOSED") {
    return "closed";
  }
  return FIELD_OF.find(([field]) => fields[field] !== undefined)?.[1] ?? "failed";
}

/**
 * "Vytvořit úpravu" (04-screens §9.2): an amount for one advisor in this
 * open period with a reason (≥ 3 characters) and, optionally, the snapshot
 * it corrects. The amount is typed as Czech money and sent in haléře.
 */
export function AdjustmentDialog({ orgId, periodId, advisors, snapshots, create }: AdjustmentDialogProps) {
  const t = useTranslations("Ledger");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [advisorId, setAdvisorId] = useState(advisors[0]?.id ?? "");
  const [reference, setReference] = useState(NONE);
  const [error, setError] = useState<FieldError | null>(null);
  const [pending, startTransition] = useTransition();
  const references = [
    { id: NONE, label: t("adjustments.noReference") },
    ...snapshots.filter((snapshot) => snapshot.advisorId === advisorId).map((snapshot) => ({ id: snapshot.id, label: t("adjustments.referenceOption", { month: formatMonth(snapshot.month, locale) }) })),
  ];

  /** Focus lands on the field to fix (M13 rule, M9 re-check R9). */
  function refuse(form: HTMLFormElement, field: "amount" | "reason") {
    setError(field);
    form.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
  }

  function submit(element: HTMLFormElement) {
    const form = new FormData(element);
    const amountMinor = parseAmountInput(String(form.get("amount") ?? ""));
    const reason = String(form.get("reason") ?? "").trim();
    if (amountMinor === null || amountMinor === 0) {
      refuse(element, "amount");
      return;
    }
    if (reason.length < 3) {
      refuse(element, "reason");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await create({ orgId, periodId, advisorId, amountMinor, reason, ...(reference === NONE ? {} : { referencesSnapshotId: reference }) });
      if (result.ok) {
        setOpen(false);
        toast({ tone: "success", message: t("adjustments.saved") });
        return;
      }
      setError(errorOf(result.code, result.fieldErrors ?? {}));
    });
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={!online || advisors.length === 0} className={buttonClasses("secondary")}>
        {t("adjustments.create")}
      </button>
      <AppDialog title={t("adjustments.title")} closeLabel={tc("close")} isOpen={open} onOpenChange={(next) => (pending ? undefined : setOpen(next))}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit(event.currentTarget);
          }}
          className="flex flex-col gap-4"
        >
          <SelectField
            label={t("adjustments.advisor")}
            options={advisors.map((advisor) => ({ id: advisor.id, label: advisor.name }))}
            selectedKey={advisorId}
            onSelectionChange={(key) => {
              setAdvisorId(key);
              setReference(NONE);
            }}
            autoFocus
          />
          <div className="flex flex-col gap-1">
            <label htmlFor="adjustment-amount" className={LABEL_CLASSES}>
              {t("adjustments.amount")}
            </label>
            <input
              id="adjustment-amount"
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              aria-describedby="adjustment-amount-hint"
              aria-invalid={error === "amount"}
              className={`${INPUT_CLASSES} tabular-nums`}
            />
            <span id="adjustment-amount-hint" className={DESCRIPTION_CLASSES}>
              {t("adjustments.amountHint")}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="adjustment-reason" className={LABEL_CLASSES}>
              {t("adjustments.reason")}
            </label>
            <textarea
              id="adjustment-reason"
              name="reason"
              rows={3}
              maxLength={MAX_REASON}
              placeholder={t("adjustments.reasonPlaceholder")}
              aria-invalid={error === "reason"}
              className={`${INPUT_CLASSES} h-auto py-2 md:h-auto`}
            />
          </div>
          <SelectField label={t("adjustments.reference")} options={references} selectedKey={reference} onSelectionChange={setReference} />
          {error === null ? null : (
            <p role="alert" className={FIELD_ERROR_CLASSES}>
              {t(`adjustments.errors.${error}`)}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} disabled={pending} className={buttonClasses("secondary")}>
              {t("close.cancel")}
            </button>
            <button type="submit" disabled={pending || !online} className={buttonClasses("primary")}>
              {t("adjustments.submit")}
            </button>
          </div>
        </form>
      </AppDialog>
    </>
  );
}
