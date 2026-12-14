"use client";

import { Check, ChevronDown, Search, SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type Ref, useState } from "react";
import { Button, MenuTrigger } from "react-aria-components";

import { formatCount, formatMoneyMinor, formatMonth } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { buttonClasses, ICON, INPUT_CLASSES } from "@/shared/ui/styles";

import { EXCEPTION_KINDS, type InboxQuery } from "../../schemas";
import type { FilterOption, InboxDto } from "../../server/inbox";
import { ClaimsMenu } from "./claims-menu";
import { Kbd } from "./inbox-list";

/**
 * The toolbar (04-screens §6): open count and money missing, the period,
 * filters as menus that rewrite the URL (so a filtered inbox can be shared
 * and reloaded), the search box (`/`) and the shortcut sheet (`?`).
 */

type FilterKey = "insurer" | "kind" | "advisor" | "assignee";

export function inboxHref(orgId: string, query: InboxQuery, patch: Partial<Record<keyof InboxQuery, string | undefined>>): string {
  const merged: Record<string, string | undefined> = { ...query, ...patch };
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) {
    if (value !== undefined && value !== "") {
      params.set(key, value);
    }
  }
  const search = params.toString();
  return `/app/${orgId}/exceptions${search === "" ? "" : `?${search}`}`;
}

function FilterMenu({ label, value, options, onPick }: { label: string; value: string | undefined; options: FilterOption[]; onPick: (id: string | undefined) => void }) {
  const t = useTranslations("Inbox");
  const current = options.find((option) => option.id === value);
  return (
    <MenuTrigger>
      <Button className={`${buttonClasses("ghost", "sm")} ${current === undefined ? "" : "text-fg"}`}>
        {current === undefined ? label : `${label}: ${current.label}`}
        <ChevronDown size={16} {...ICON} className="text-fg-subtle" />
      </Button>
      <MenuPopover label={label}>
        <MenuEntry id="__all" onAction={() => onPick(undefined)} textValue={t("filters.all")}>
          <span className="flex w-4 justify-center">{value === undefined ? <Check size={16} {...ICON} /> : null}</span>
          {t("filters.all")}
        </MenuEntry>
        {options.map((option) => (
          <MenuEntry key={option.id} id={option.id} onAction={() => onPick(option.id)} textValue={option.label}>
            <span className="flex w-4 justify-center">{option.id === value ? <Check size={16} {...ICON} /> : null}</span>
            {option.label}
          </MenuEntry>
        ))}
      </MenuPopover>
    </MenuTrigger>
  );
}

interface InboxToolbarProps {
  orgId: string;
  inbox: InboxDto;
  query: InboxQuery;
  searchRef: Ref<HTMLInputElement>;
  /** The claims export lives in the missing-payment group header (04 §6); here only when that group is gone. */
  showClaims: boolean;
  onHelp: () => void;
}

const FILTER_KEYS = ["insurer", "kind", "advisor", "assignee", "snoozed"] as const;

/**
 * Desktop: one row with every filter. Phones (04 §6 375, M9 review M10):
 * period and count, a search icon that opens the search field, and one
 * *Filtry (n)* button whose sheet holds the filters.
 */
export function InboxToolbar({ orgId, inbox, query, searchRef, showClaims, onHelp }: InboxToolbarProps) {
  const t = useTranslations("Inbox");
  const tl = useTranslations("Lines");
  const locale = useLocale();
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(query.q !== undefined);
  const go = (patch: Partial<Record<keyof InboxQuery, string | undefined>>) => router.push(inboxHref(orgId, query, patch), { scroll: false });
  const activeFilters = FILTER_KEYS.filter((key) => query[key] !== undefined).length;

  const filters: { key: FilterKey; label: string; options: FilterOption[] }[] = [
    { key: "insurer", label: t("filters.insurer"), options: inbox.filters.insurers },
    { key: "kind", label: t("filters.kind"), options: EXCEPTION_KINDS.map((kind) => ({ id: kind, label: tl(`exceptionKinds.${kind}`) })) },
    ...(inbox.isManager
      ? [
          { key: "advisor" as const, label: t("filters.advisor"), options: inbox.filters.advisors },
          {
            key: "assignee" as const,
            label: t("filters.assignee"),
            options: [{ id: "me", label: t("filters.me") }, { id: "none", label: t("filters.nobody") }, ...inbox.filters.assignees],
          },
        ]
      : []),
  ];

  const filterControls = (onPicked: () => void) => (
    <>
      {filters.map((filter) => (
        <FilterMenu
          key={filter.key}
          label={filter.label}
          value={query[filter.key]}
          options={filter.options}
          onPick={(id) => {
            onPicked();
            go({ [filter.key]: id });
          }}
        />
      ))}
      {inbox.snoozedCount === 0 && query.snoozed === undefined ? null : (
        <button
          type="button"
          onClick={() => {
            onPicked();
            go({ snoozed: query.snoozed === undefined ? "1" : undefined });
          }}
          className={buttonClasses("ghost", "sm")}
        >
          {query.snoozed === undefined ? t("snoozedView", { count: inbox.snoozedCount }) : t("openView")}
        </button>
      )}
    </>
  );

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-2 py-1 md:px-5 md:py-2 xl:px-6">
      <MenuTrigger>
        <Button className={buttonClasses("ghost", "sm")}>
          {formatMonth(inbox.period, locale)}
          <ChevronDown size={16} {...ICON} className="text-fg-subtle" />
        </Button>
        <MenuPopover label={t("period")}>
          {inbox.periods.map((period) => (
            <MenuEntry key={period} id={period} onAction={() => go({ period })} textValue={formatMonth(period, locale)}>
              <span className="flex w-4 justify-center">{period === inbox.period ? <Check size={16} {...ICON} /> : null}</span>
              {formatMonth(period, locale)}
            </MenuEntry>
          ))}
        </MenuPopover>
      </MenuTrigger>
      <p className="mr-auto min-w-0 truncate text-sm text-fg-muted md:mr-2" data-testid="inbox-summary">
        <span className="font-medium text-fg tabular-nums" data-testid="open-count">
          {formatCount(inbox.openCount, locale)}
        </span>{" "}
        {t("open", { count: inbox.openCount })}
        {inbox.missingMinor === 0 ? null : (
          <span className="hidden md:inline">
            {" · "}
            {t("missingPrefix")} <span className="text-danger-text tabular-nums">{formatMoneyMinor(inbox.missingMinor, locale)}</span>
          </span>
        )}
      </p>
      <button
        type="button"
        onClick={() => setSearchOpen((open) => !open)}
        aria-expanded={searchOpen}
        aria-label={t("filters.searchLabel")}
        className={`${buttonClasses("ghost", "icon-sm")} md:hidden`}
      >
        <Search size={16} {...ICON} />
      </button>
      <button type="button" onClick={() => setSheetOpen(true)} className={`${buttonClasses("ghost", "sm")} md:hidden`}>
        <SlidersHorizontal size={16} {...ICON} />
        {t("filters.button", { count: activeFilters })}
      </button>
      <div className="hidden flex-wrap items-center gap-1 md:flex">{filterControls(() => undefined)}</div>
      {showClaims ? <ClaimsMenu claims={inbox.claims} href={(insurerId) => claimsHref(orgId, insurerId, inbox.period)} /> : null}
      <form
        role="search"
        className={`${searchOpen ? "flex" : "hidden"} w-full items-center gap-2 pb-1 md:ml-auto md:flex md:w-auto md:pb-0`}
        onSubmit={(event) => {
          event.preventDefault();
          const q = new FormData(event.currentTarget).get("q");
          go({ q: typeof q === "string" && q.trim() !== "" ? q.trim() : undefined });
        }}
      >
        <label className="relative flex flex-1 items-center">
          <span className="sr-only">{t("filters.searchLabel")}</span>
          <Search size={16} {...ICON} className="pointer-events-none absolute left-2 text-fg-subtle" />
          <input ref={searchRef} name="q" type="search" defaultValue={query.q ?? ""} maxLength={80} placeholder={t("filters.search")} className={`${INPUT_CLASSES} pl-8 md:w-56`} />
        </label>
        <button type="button" onClick={onHelp} aria-label={t("help.title")} className={`${buttonClasses("ghost", "icon-sm")} hidden md:inline-flex`}>
          <Kbd>?</Kbd>
        </button>
      </form>
      <AppDialog title={t("filters.title")} closeLabel={t("close")} isOpen={sheetOpen} onOpenChange={setSheetOpen}>
        <div className="flex flex-col items-start gap-2">{filterControls(() => setSheetOpen(false))}</div>
      </AppDialog>
    </div>
  );
}

export function claimsHref(orgId: string, insurerId: string, period: string): string {
  return `/api/exports/claims?orgId=${orgId}&insurerId=${insurerId}&period=${period}`;
}
