"use client";

import { Banknote, Check, ChevronDown, ChevronRight, FileWarning, MoreHorizontal, Send, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button, MenuTrigger } from "react-aria-components";

import { LegalCitation, MissingLegalRule } from "@/features/legal/components/legal-citation";
import { addDays } from "@/features/legal/dates";
import { dateOf } from "@/shared/calendar-day";
import { formatDate } from "@/shared/format";
import { MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import { daysUntil, effectiveStatus, isMissed } from "../grouping";
import type { DeadlineItemDto } from "../server/deadlines";

export type RowAction = { op: "done" } | { op: "reopen" } | { op: "snooze"; until: string } | { op: "snooze-custom" } | { op: "assign" } | { op: "note" };

const KIND_ICON = { renewal_notice: Send, statement_overdue: FileWarning, clawback_expected: Undo2, payout_due: Banknote } as const;

/**
 * One deadline (04-screens §10): date column with the relative due, kind
 * icon and sentence, one secondary line, ghost actions (*Hotovo*, *Odložit*,
 * ⋯). On phones a card with a 44 px outlined *Hotovo*. The legal citation
 * of a renewal expands inline.
 */
export function DeadlineRow({
  orgId,
  item,
  today,
  online,
  isManager,
  focused,
  onFocusRow,
  onAction,
}: {
  orgId: string;
  item: DeadlineItemDto;
  today: string;
  online: boolean;
  isManager: boolean;
  focused: boolean;
  onFocusRow: () => void;
  onAction: (item: DeadlineItemDto, action: RowAction) => void;
}) {
  const t = useTranslations("Deadlines");
  const tb = useTranslations("Book");
  const tl = useTranslations("Legal");
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const day = (value: string) => formatDate(dateOf(value), locale);
  const weekday = new Intl.DateTimeFormat(locale === "cs" ? "cs-CZ" : "en-GB", { weekday: "short", timeZone: "UTC" }).format(dateOf(item.dueOn));
  const status = effectiveStatus(item, today);
  const until = daysUntil(item.dueOn, today);
  // A renewal past the day its notice must arrive is missed (R2): quiet, never "overdue".
  const missed = status === "open" && isMissed(item, today);
  const relative = missed ? t("relative.missed") : until < 0 ? t("relative.overdue", { count: -until }) : until === 0 ? t("relative.today") : until === 1 ? t("relative.tomorrow") : t("relative.inDays", { count: until });
  const tone = status !== "open" || missed ? "text-fg-muted" : until < 0 ? "text-danger-text" : until <= 3 ? "text-warning-text" : "text-fg-muted";
  const Icon = KIND_ICON[item.kind];
  const month = item.month === null ? "" : new Intl.DateTimeFormat(locale === "cs" ? "cs-CZ" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(dateOf(`${item.month}-01`));
  const product = item.productLine === null ? "" : tb(`products.${item.productLine}`);

  const sentence = (() => {
    switch (item.kind) {
      case "renewal_notice":
        return t("sentences.renewal", { client: item.clientName ?? "" });
      case "statement_overdue":
        return until < 0 ? t("sentences.statementLate", { insurer: item.insurerName ?? "", month, date: day(item.dueOn) }) : t("sentences.statementDue", { insurer: item.insurerName ?? "", month, date: day(item.dueOn) });
      case "clawback_expected":
        return t("sentences.clawback", { client: item.clientName ?? "" });
      case "payout_due":
        return t("sentences.payout", { month });
    }
  })();
  const secondary = [
    item.policyNumber,
    item.insurerName,
    product === "" ? null : product,
    item.noticeDeadline === null || missed ? null : t("mustArrive", { date: day(item.noticeDeadline) }),
    item.kind === "clawback_expected" ? t("clawbackHint") : null,
    item.advisorName,
    item.assigneeName === null ? null : t("assignedTo", { name: item.assigneeName }),
    status === "snoozed" && item.snoozedUntil !== null ? t("snoozedUntil", { date: day(item.snoozedUntil) }) : null,
  ].filter((part): part is string => part !== null && part !== "");

  const actionsDisabled = !online || !item.canAct;
  return (
    <li
      data-deadline-row={item.key}
      tabIndex={focused ? 0 : -1}
      onFocus={onFocusRow}
      aria-label={`${weekday} ${day(item.dueOn)}, ${sentence}`}
      className="flex flex-col gap-2 rounded-md border border-line bg-raised p-3 outline-offset-2 md:flex-row md:items-start md:gap-4 md:rounded-none md:border-0 md:border-b md:bg-transparent md:px-2 md:py-2"
    >
      <div className="flex shrink-0 gap-2 tabular-nums md:w-28 md:flex-col md:gap-0">
        <span className="text-sm font-medium">
          {weekday} {day(item.dueOn)}
        </span>
        <span className={`text-sm ${tone}`}>{relative}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className={`flex items-start gap-1.5 text-md md:text-base ${status === "open" ? "text-fg" : "text-fg-muted"}`}>
          <Icon size={16} {...ICON} className="mt-0.5 shrink-0 text-fg-subtle" />
          <span className="break-words">{sentence}</span>
        </p>
        {secondary.length === 0 ? null : <p className="text-sm break-words text-fg-muted">{secondary.join(" · ")}</p>}
        {missed && item.renewsOn !== null ? <p className="text-sm text-fg-muted">{t("missedHint", { date: day(item.renewsOn) })}</p> : null}
        {item.note === null ? null : <p className="text-sm whitespace-pre-line text-fg-muted">„{item.note}“</p>}
        {item.kind === "renewal_notice" && item.citation !== null ? (
          <div>
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className={`${buttonClasses("link")} min-h-6 text-sm pointer-coarse:min-h-(--k-control-lg)`}>
              {expanded ? <ChevronDown size={14} {...ICON} /> : <ChevronRight size={14} {...ICON} />}
              {tl(`labels.${item.citation.rule.code}`)}
            </button>
            {expanded ? (
              <div className="pt-2">
                <LegalCitation citation={item.citation} />
              </div>
            ) : null}
          </div>
        ) : null}
        {item.missingRule && item.noticeDeadline !== null ? <MissingLegalRule periodEnd={item.noticeDeadline} /> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {status === "done" ? (
          <Button isDisabled={actionsDisabled} onPress={() => onAction(item, { op: "reopen" })} className={buttonClasses("ghost", "sm")}>
            {t("reopen")}
          </Button>
        ) : (
          <>
            <Button isDisabled={actionsDisabled} onPress={() => onAction(item, { op: "done" })} className={`${buttonClasses("secondary", "sm")} md:border-0 md:bg-transparent md:text-fg-muted`}>
              <Check size={16} {...ICON} />
              {t("done")}
            </Button>
            <MenuTrigger>
              <Button isDisabled={actionsDisabled} className={buttonClasses("ghost", "sm")}>
                {t("snooze")}
              </Button>
              <MenuPopover label={t("snooze")}>
                <MenuEntry id="tomorrow" onAction={() => onAction(item, { op: "snooze", until: addDays(today, 1) })}>
                  {t("snoozeTomorrow")}
                </MenuEntry>
                <MenuEntry id="week" onAction={() => onAction(item, { op: "snooze", until: addDays(today, 7) })}>
                  {t("snoozeWeek")}
                </MenuEntry>
                <MenuEntry id="custom" onAction={() => onAction(item, { op: "snooze-custom" })}>
                  {t("snoozeCustom")}
                </MenuEntry>
              </MenuPopover>
            </MenuTrigger>
          </>
        )}
        <MenuTrigger>
          <Button aria-label={t("more", { what: sentence })} className={buttonClasses("ghost", "icon-sm")}>
            <MoreHorizontal size={16} {...ICON} />
          </Button>
          <MenuPopover label={t("moreLabel")}>
            {isManager ? (
              <MenuEntry id="assign" isDisabled={!online} onAction={() => onAction(item, { op: "assign" })}>
                {t("assign")}
              </MenuEntry>
            ) : null}
            <MenuEntry id="note" isDisabled={actionsDisabled} onAction={() => onAction(item, { op: "note" })}>
              {t("note")}
            </MenuEntry>
            {item.policyId === null ? null : (
              <MenuEntry id="open" href={`/app/${orgId}/book/${item.policyId}`}>
                {t("openPolicy")}
              </MenuEntry>
            )}
          </MenuPopover>
        </MenuTrigger>
      </div>
    </li>
  );
}
