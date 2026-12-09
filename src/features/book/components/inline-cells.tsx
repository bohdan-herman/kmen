"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { Button, Dialog, Heading, Input, MenuTrigger, NumberField, Popover } from "react-aria-components";

import { formatMoneyMinor } from "@/shared/format";
import { MenuEntry, MenuPopover, POPOVER } from "@/shared/ui/menu";
import { buttonClasses, INPUT_CLASSES } from "@/shared/ui/styles";

import type { AdvisorOptionDto } from "../server/detail";
import type { PolicyRowDto } from "../server/query";

/** A conflict on one row: the row as it is now, who changed it, and the user's own edit. */
export interface RowConflict {
  current: PolicyRowDto;
  changedBy: string | null;
  mine: { field: "premium"; premiumAnnualMinor: number } | { field: "advisor"; advisorId: string; advisorName: string };
}

/**
 * Inline edit of the premium (03 §9.2): Enter saves, Tab saves and moves on,
 * Esc cancels. Czech input as typed (`4812,5`, `4 812,50`), formatted on blur.
 */
export function PremiumEditor({ value, onCommit, onCancel }: { value: number; onCommit: (minor: number) => void; onCancel: () => void }) {
  const t = useTranslations("Book");
  const [draft, setDraft] = useState(value / 100);
  const commit = () => {
    const minor = Math.round(draft * 100);
    if (Number.isFinite(minor) && minor !== value) {
      onCommit(minor);
    } else {
      onCancel();
    }
  };
  return (
    <NumberField
      aria-label={t("columns.premium")}
      value={draft}
      onChange={setDraft}
      minValue={0.01}
      formatOptions={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
      autoFocus
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <Input inputMode="decimal" className={`${INPUT_CLASSES} h-(--k-control-sm) text-right tabular-nums md:h-(--k-control-sm)`} />
    </NumberField>
  );
}

/** Inline advisor change (managers): a menu that must be opened, so no type-ahead commits a change (M1 review B2). */
export function AdvisorEditor({ advisors, currentId, onCommit, onCancel }: { advisors: AdvisorOptionDto[]; currentId: string; onCommit: (advisor: AdvisorOptionDto) => void; onCancel: () => void }) {
  const t = useTranslations("Book");
  return (
    <MenuTrigger defaultOpen onOpenChange={(open) => (open ? undefined : onCancel())}>
      <Button className={buttonClasses("secondary", "sm")}>{t("inline.chooseAdvisor")}</Button>
      <MenuPopover label={t("inline.chooseAdvisor")}>
        {advisors.map((advisor) => (
          <MenuEntry key={advisor.id} id={advisor.id} isDisabled={advisor.id === currentId} onAction={() => onCommit(advisor)}>
            {advisor.name}
          </MenuEntry>
        ))}
      </MenuPopover>
    </MenuTrigger>
  );
}

/**
 * Version conflict on an inline edit (03 §9.2): the other person's value and
 * when, with *Ponechat jejich* and *Přepsat mým*.
 */
export function ConflictPopover({
  conflict,
  triggerRef,
  onKeepTheirs,
  onOverwrite,
}: {
  conflict: RowConflict;
  triggerRef: RefObject<HTMLElement | null>;
  onKeepTheirs: () => void;
  onOverwrite: () => void;
}) {
  const t = useTranslations("Book");
  const locale = useLocale();
  const theirs = conflict.mine.field === "premium" ? formatMoneyMinor(conflict.current.premiumAnnualMinor, locale) : conflict.current.advisorName;
  const mine = conflict.mine.field === "premium" ? formatMoneyMinor(conflict.mine.premiumAnnualMinor, locale) : conflict.mine.advisorName;
  return (
    <Popover triggerRef={triggerRef} isOpen onOpenChange={(open) => (open ? undefined : onKeepTheirs())} placement="bottom start" offset={4} className={POPOVER}>
      <Dialog className="flex max-w-80 flex-col gap-3 p-2 outline-none" aria-label={t("conflict.title")}>
        <Heading slot="title" className="text-base font-semibold">
          {t("conflict.title")}
        </Heading>
        <p className="text-sm text-fg-muted">
          {conflict.changedBy === null ? t("conflict.bodyAnonymous", { value: theirs }) : t("conflict.body", { name: conflict.changedBy, value: theirs })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button className={buttonClasses("secondary", "sm")} onPress={onKeepTheirs} autoFocus>
            {t("conflict.keepTheirs")}
          </Button>
          <Button className={buttonClasses("primary", "sm")} onPress={onOverwrite}>
            {t("conflict.overwrite", { value: mine })}
          </Button>
        </div>
      </Dialog>
    </Popover>
  );
}

/** A cell's content with the conflict popover anchored to it. */
export function ConflictAnchor({ conflict, onKeepTheirs, onOverwrite, children }: { conflict: RowConflict; onKeepTheirs: () => void; onOverwrite: () => void; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={ref} className="underline decoration-warning-line decoration-wavy">
        {children}
      </span>
      <ConflictPopover conflict={conflict} triggerRef={ref} onKeepTheirs={onKeepTheirs} onOverwrite={onOverwrite} />
    </>
  );
}
