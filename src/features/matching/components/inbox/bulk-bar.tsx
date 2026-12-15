"use client";

import { Ellipsis, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button, MenuTrigger } from "react-aria-components";

import { formatCount, formatMoneyMinor } from "@/shared/format";
import { MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import { MAX_BULK } from "../../schemas";
import { Kbd } from "./inbox-list";

/**
 * The bulk-action bar (03 §19): count and sum of the selection, the primary
 * bulk action first, the rest in `⋯`. Over 1,000 selected the actions are
 * disabled with the limit message; offline they are disabled too. While
 * Shift+x loads the rest of a group the bar says so and the actions wait
 * (M9 re-check R4).
 */

interface BulkBarProps {
  count: number;
  sumMinor: number;
  disabled: boolean;
  /** The size of the group Shift+x is still loading, or null. */
  loadingGroupOf: number | null;
  canManage: boolean;
  canConfirm: boolean;
  onClear: () => void;
  onClaim: () => void;
  onResolve: () => void;
  onAssign: () => void;
  onSnooze: () => void;
  onConfirm: () => void;
}

export function BulkBar(props: BulkBarProps) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  if (props.count === 0) {
    return null;
  }
  const overLimit = props.count > MAX_BULK;
  const disabled = props.disabled || overLimit;
  return (
    <div
      data-testid="bulk-bar"
      className="fixed inset-x-2 bottom-(--k-tabbar) z-(--k-z-bulkbar) flex flex-wrap items-center gap-1 rounded-lg bg-raised p-1.5 pl-2 shadow-bar md:sticky md:inset-x-auto md:bottom-3 md:mx-3"
    >
      <button type="button" onClick={props.onClear} aria-label={t("bulk.clear")} className={buttonClasses("ghost", "icon-sm")}>
        <X size={16} {...ICON} />
      </button>
      {/* Count and sum never truncate (M9 review m4): the actions wrap to a second line before they do. */}
      <span className="mr-auto pl-1 text-sm">
        {props.loadingGroupOf !== null ? (
          <span role="status" className="whitespace-nowrap text-fg-muted tabular-nums">
            {t("bulk.loadingGroup", { count: formatCount(props.count, locale), total: formatCount(props.loadingGroupOf, locale) })}
          </span>
        ) : overLimit ? (
          <span className="text-danger-text">{t("bulk.limit", { max: formatCount(MAX_BULK, locale) })}</span>
        ) : (
          <>
            <span className="font-medium whitespace-nowrap tabular-nums">{t("bulk.selected", { count: props.count })}</span>
            {" · "}
            <span className="whitespace-nowrap text-fg-muted tabular-nums">{formatMoneyMinor(props.sumMinor, locale)}</span>
          </>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1">
      {props.canConfirm ? (
        <button type="button" disabled={disabled} onClick={props.onConfirm} className={buttonClasses("primary")}>
          {t("bulk.confirm")}
        </button>
      ) : (
        <button type="button" disabled={disabled} onClick={props.onClaim} className={buttonClasses("primary")}>
          {t("resolutions.claim_raised")} <Kbd onAccent>C</Kbd>
        </button>
      )}
      <button type="button" disabled={disabled} onClick={props.onResolve} className={buttonClasses("ghost")}>
        {t("resolve")} <Kbd>E</Kbd>
      </button>
      {props.canManage ? (
        <MenuTrigger>
          <Button isDisabled={disabled} aria-label={t("bulk.more")} className={buttonClasses("ghost", "icon-md")}>
            <Ellipsis size={16} {...ICON} />
          </Button>
          <MenuPopover label={t("bulk.more")}>
            <MenuEntry id="assign" onAction={props.onAssign} textValue={t("assign")}>
              {t("assign")}
            </MenuEntry>
            <MenuEntry id="snooze" onAction={props.onSnooze} textValue={t("snooze")}>
              {t("snooze")}
            </MenuEntry>
            {props.canConfirm ? (
              <MenuEntry id="claim" onAction={props.onClaim} textValue={t("resolutions.claim_raised")}>
                {t("resolutions.claim_raised")}
              </MenuEntry>
            ) : null}
          </MenuPopover>
        </MenuTrigger>
      ) : null}
      </span>
    </div>
  );
}
