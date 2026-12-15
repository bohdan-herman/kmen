"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { formatMoneyMinor, formatMonth } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, FIELD_ERROR_CLASSES } from "@/shared/ui/styles";
import { toast } from "@/shared/ui/toast";
import { useOnline } from "@/shared/ui/use-online";

import type { ClosedPeriodDto } from "../server/close";
import { capitalise } from "./ledger-format";

export interface ClosePeriodProps {
  orgId: string;
  periodId: string;
  version: number;
  month: string;
  advisorCount: number;
  payoutsMinor: number;
  openExceptions: number;
  openExceptionsMinor: number;
  inboxHref: string;
  /** False while an earlier period is open or statements are still being matched; the page says why. */
  canClose: boolean;
  /** Arrived from the periods list's *Uzavřít …* (04 §9.1): open the dialog at once. */
  initiallyOpen?: boolean;
  close: (input: unknown) => Promise<Result<ClosedPeriodDto>>;
}

type Failure = "conflict" | "matching" | "earlierOpen" | "openExceptions" | "closed" | "failed";

function failureOf(result: Exclude<Result<ClosedPeriodDto>, { ok: true }>): Failure {
  if (result.code === "PERIOD_CLOSED") {
    return "closed";
  }
  if (result.code !== "CONFLICT") {
    return "failed";
  }
  const fields = result.fieldErrors ?? {};
  if (fields.periodId?.includes("matching") === true) {
    return "matching";
  }
  if (fields.periodId?.includes("earlier_open") === true) {
    return "earlierOpen";
  }
  return fields.writeOffOpen === undefined ? "conflict" : "openExceptions";
}

/**
 * Close a period (04-screens §9.2, US-40): a confirmation that restates the
 * totals, with the choice to resolve or write off open exceptions. The
 * dialog stays open on failure — nothing changed — and a version conflict
 * asks to check the refreshed totals (the action revalidates the page).
 * Success is final: a toast without undo.
 */
export function ClosePeriod(props: ClosePeriodProps) {
  const t = useTranslations("Ledger");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const online = useOnline();
  const [open, setOpen] = useState(props.initiallyOpen === true && props.canClose);
  const [writeOff, setWriteOff] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, startTransition] = useTransition();
  const month = formatMonth(props.month, locale);
  const blocked = props.openExceptions > 0 && !writeOff;

  function submit() {
    setFailure(null);
    startTransition(async () => {
      const result = await props.close({ orgId: props.orgId, periodId: props.periodId, expectedVersion: props.version, writeOffOpen: writeOff });
      if (result.ok) {
        setOpen(false);
        toast({ tone: "success", message: t("close.done", { month: capitalise(month) }) });
        return;
      }
      setFailure(failureOf(result));
    });
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={!online || !props.canClose} className={buttonClasses("primary")}>
        {t("close.open")}
      </button>
      <AppDialog
        title={t("close.title", { month })}
        closeLabel={tc("close")}
        isOpen={open}
        onOpenChange={(next) => (pending ? undefined : setOpen(next))}
        size="lg"
        role="alertdialog"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="flex flex-col gap-4"
        >
          <p className="text-base">
            {t("close.restate", { count: props.advisorCount, total: formatMoneyMinor(props.payoutsMinor, locale) })}
          </p>
          <p className="text-sm text-fg-muted">{t("close.final")}</p>
          {props.openExceptions === 0 ? null : (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-base font-medium">
                {t("close.remaining", { count: props.openExceptions, amount: formatMoneyMinor(props.openExceptionsMinor, locale) })}
              </legend>
              <label className="flex items-start gap-2">
                <input type="radio" name="open-exceptions" checked={!writeOff} onChange={() => setWriteOff(false)} className="mt-1" />
                <span className="flex flex-col">
                  <span>{t("close.resolveFirst")}</span>
                  <Link href={props.inboxHref} className="text-sm text-accent-text underline underline-offset-2">
                    {t("close.openInbox")}
                  </Link>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="open-exceptions" checked={writeOff} onChange={() => setWriteOff(true)} className="mt-1" />
                <span>{t("close.writeOff")}</span>
              </label>
            </fieldset>
          )}
          {pending ? (
            <p role="status" className="text-sm text-fg-muted">
              {t("close.closing", { count: props.advisorCount })}
            </p>
          ) : null}
          {failure === null ? null : (
            <p role="alert" className={FIELD_ERROR_CLASSES}>
              {t(`close.failures.${failure}`)}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} disabled={pending} className={buttonClasses("secondary")}>
              {t("close.cancel")}
            </button>
            <button type="submit" disabled={pending || blocked || !online} className={buttonClasses("primary")}>
              {t("close.confirm", { month })}
            </button>
          </div>
        </form>
      </AppDialog>
    </>
  );
}
