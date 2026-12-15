"use client";

import { Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button, MenuTrigger } from "react-aria-components";

import { formatCount } from "@/shared/format";
import { MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { buttonClasses, ICON } from "@/shared/ui/styles";
import { IconTooltip } from "@/shared/ui/tooltip";

import type { InboxDto } from "../../server/inbox";

/**
 * *Exportovat reklamaci* (04 §6): one CSV per insurer of the period's claims.
 * In a group header it is an icon button with a tooltip, so the group title
 * keeps its room (M9 re-check m5).
 */
export function ClaimsMenu({ claims, href, iconOnly = false }: { claims: InboxDto["claims"]; href: (insurerId: string) => string; iconOnly?: boolean }) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  if (claims.length === 0) {
    return null;
  }
  return (
    <MenuTrigger>
      {iconOnly ? (
        <IconTooltip label={t("exportClaims")}>
          <Button aria-label={t("exportClaims")} className={`${buttonClasses("ghost", "icon-sm")} pointer-coarse:size-(--k-control-lg)`}>
            <Download size={16} {...ICON} />
          </Button>
        </IconTooltip>
      ) : (
        <Button className={`${buttonClasses("ghost", "sm")} shrink-0`}>
          <Download size={16} {...ICON} />
          {t("exportClaims")}
        </Button>
      )}
      <MenuPopover label={t("exportClaims")}>
        {claims.map((claim) => (
          <MenuEntry key={claim.insurerId} id={claim.insurerId} href={href(claim.insurerId)} download textValue={claim.insurerCode}>
            <span className="font-mono">{claim.insurerCode}</span>
            <span className="ml-auto text-sm text-fg-subtle tabular-nums">{formatCount(claim.count, locale)}</span>
          </MenuEntry>
        ))}
      </MenuPopover>
    </MenuTrigger>
  );
}
