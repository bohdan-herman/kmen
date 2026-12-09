"use client";

import { Check, ChevronDown, Download, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import type { Ref } from "react";
import { Button, MenuTrigger } from "react-aria-components";

import { formatCount, formatMoneyMinor, formatMonth } from "@/shared/format";
import { MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { buttonClasses, ICON, INPUT_CLASSES } from "@/shared/ui/styles";

import { EXCEPTION_KINDS, type InboxQuery } from "../../schemas";
import type { FilterOption, InboxDto } from "../../server/inbox";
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
  onHelp: () => void;
}

export function InboxToolbar({ orgId, inbox, query, searchRef, onHelp }: InboxToolbarProps) {
  const t = useTranslations("Inbox");
  const tl = useTranslations("Lines");
  const locale = useLocale();
  const router = useRouter();
  const go = (patch: Partial<Record<keyof InboxQuery, string | undefined>>) => router.push(inboxHref(orgId, query, patch), { scroll: false });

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

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 md:px-5 xl:px-6">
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
      <p className="mr-2 text-sm text-fg-muted" data-testid="inbox-summary">
        <span className="font-medium text-fg tabular-nums" data-testid="open-count">
          {formatCount(inbox.openCount, locale)}
        </span>{" "}
        {t("open", { count: inbox.openCount })}
        {inbox.missingMinor === 0 ? null : (
          <>
            {" · "}
            {t("missingPrefix")} <span className="text-danger-text tabular-nums">{formatMoneyMinor(inbox.missingMinor, locale)}</span>
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        {filters.map((filter) => (
          <FilterMenu key={filter.key} label={filter.label} value={query[filter.key]} options={filter.options} onPick={(id) => go({ [filter.key]: id })} />
        ))}
        {inbox.snoozedCount === 0 && query.snoozed === undefined ? null : (
          <button type="button" onClick={() => go({ snoozed: query.snoozed === undefined ? "1" : undefined })} className={buttonClasses("ghost", "sm")}>
            {query.snoozed === undefined ? t("snoozedView", { count: inbox.snoozedCount }) : t("openView")}
          </button>
        )}
      </div>
      {inbox.claims.length === 0 ? null : (
        <MenuTrigger>
          <Button className={buttonClasses("ghost", "sm")}>
            <Download size={16} {...ICON} />
            {t("exportClaims")}
          </Button>
          <MenuPopover label={t("exportClaims")}>
            {inbox.claims.map((claim) => (
              <MenuEntry
                key={claim.insurerId}
                id={claim.insurerId}
                href={`/api/exports/claims?orgId=${orgId}&insurerId=${claim.insurerId}&period=${inbox.period}`}
                download
                textValue={claim.insurerCode}
              >
                <span className="font-mono">{claim.insurerCode}</span>
                <span className="ml-auto text-sm text-fg-subtle tabular-nums">{formatCount(claim.count, locale)}</span>
              </MenuEntry>
            ))}
          </MenuPopover>
        </MenuTrigger>
      )}
      <form
        role="search"
        className="ml-auto flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const q = new FormData(event.currentTarget).get("q");
          go({ q: typeof q === "string" && q.trim() !== "" ? q.trim() : undefined });
        }}
      >
        <label className="relative flex items-center">
          <span className="sr-only">{t("filters.searchLabel")}</span>
          <Search size={16} {...ICON} className="pointer-events-none absolute left-2 text-fg-subtle" />
          <input ref={searchRef} name="q" type="search" defaultValue={query.q ?? ""} maxLength={80} placeholder={t("filters.search")} className={`${INPUT_CLASSES} pl-8 md:w-56`} />
        </label>
        <button type="button" onClick={onHelp} aria-label={t("help.title")} className={`${buttonClasses("ghost", "icon-sm")} hidden md:inline-flex`}>
          <Kbd>?</Kbd>
        </button>
      </form>
    </div>
  );
}
