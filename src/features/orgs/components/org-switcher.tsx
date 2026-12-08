"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, MenuTrigger } from "react-aria-components";

import { MenuDivider, MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { ICON } from "@/shared/ui/styles";

import type { OrganizationSummary } from "../server/organizations";

interface OrgSwitcherProps {
  current: OrganizationSummary;
  organizations: OrganizationSummary[];
  /** Compact trigger (rail and phone top bar) shows the name only. */
  compact?: boolean;
}

function DemoMarker({ label }: { label: string }) {
  return <span className="rounded-sm border border-info-line px-1 text-xs text-info-text">{label}</span>;
}

/** Organisation switcher (03 §25.1): name, role, demo marker; switching is a full navigation. */
export function OrgSwitcher({ current, organizations, compact = false }: OrgSwitcherProps) {
  const t = useTranslations("Shell");
  return (
    <MenuTrigger>
      <Button
        className={`flex min-h-(--k-control-lg) min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-hover data-pressed:bg-pressed ${compact ? "w-auto max-w-full" : "w-full"}`}
      >
        <span className={`flex min-w-0 flex-col ${compact ? "" : "flex-1"}`}>
          <span className="sr-only">{t("orgSwitcher")}: </span>
          <span className="flex items-center gap-1.5">
            <span className="truncate text-base font-semibold text-fg">{current.name}</span>
            {current.kind === "demo" ? <DemoMarker label={t("demoMarker")} /> : null}
          </span>
          {compact ? null : <span className="text-xs text-fg-subtle">{t(`roles.${current.role}`)}</span>}
        </span>
        <ChevronsUpDown size={16} {...ICON} className="shrink-0 text-fg-subtle" />
      </Button>
      <MenuPopover label={t("orgSwitcher")}>
        {organizations.map((org) => (
          <MenuEntry key={org.id} id={org.id} href={`/app/${org.id}`} textValue={org.name}>
            <span className="flex w-4 shrink-0 justify-center">{org.id === current.id ? <Check size={16} {...ICON} /> : null}</span>
            <span className="min-w-0 flex-1 truncate">{org.name}</span>
            <span className="text-xs text-fg-subtle">{t(`roles.${org.role}`)}</span>
          </MenuEntry>
        ))}
        <MenuDivider />
        <MenuEntry id="new" href={`/app/new?from=${current.id}`} textValue={t("newOrganization")}>
          <Plus size={16} {...ICON} className="shrink-0" />
          {t("newOrganization")}
        </MenuEntry>
      </MenuPopover>
    </MenuTrigger>
  );
}
