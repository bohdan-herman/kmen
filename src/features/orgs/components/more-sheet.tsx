"use client";

import { Languages, LogOut, MoreHorizontal } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { THEMES } from "@/shared/theme";
import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import { isActivePath, NavLink } from "./nav-link";
import type { MenuLink } from "./user-menu";
import { type AccountActions, useAccountActions } from "./use-account-actions";

export interface SheetLink extends MenuLink {
  exact: boolean;
}

/**
 * The fifth tab of the phone bar (03 §25.3): *Více* opens a bottom sheet
 * (03 §12) with the destinations the bar has no room for, the language, the
 * theme and sign-out. The tab reads as active while one of those destinations is open.
 */
export function MoreSheet({ links, ...actions }: { links: SheetLink[] } & AccountActions) {
  const t = useTranslations("Shell");
  const pathname = usePathname();
  const account = useAccountActions(actions);
  const [open, setOpen] = useState(false);
  const active = links.some((link) => isActivePath(pathname, link.href, link.exact));
  const close = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-xs ${active ? "text-accent-text" : "text-fg-muted"}`}
      >
        <MoreHorizontal size={20} {...ICON} />
        <span className="max-w-full truncate">{t("more")}</span>
      </button>
      <AppDialog title={t("more")} closeLabel={t("close")} isOpen={open} onOpenChange={setOpen} size="sm">
        <nav aria-label={t("moreNav")} className="-mx-3 flex flex-col gap-0.5">
          {links.map((link) => (
            <NavLink key={link.href} href={link.href} label={link.label} exact={link.exact} icon={link.icon} variant="sheet" onNavigate={close} />
          ))}
        </nav>
        <div className="-mx-3 mt-2 flex flex-col gap-0.5 border-t border-line pt-2">
          <button
            type="button"
            onClick={() => {
              close();
              account.switchLocale();
            }}
            disabled={account.pending}
            className="flex min-h-12 items-center gap-3 rounded-md px-3 text-left text-md text-fg hover:bg-hover"
          >
            <Languages size={20} {...ICON} />
            <span lang={account.otherLocale}>{account.otherLocaleName}</span>
          </button>
          <div role="group" aria-labelledby="more-theme" className="flex flex-col gap-1 px-3 py-2">
            <span id="more-theme" className="text-sm text-fg-muted">
              {t("theme")}
            </span>
            <div className="grid grid-cols-3 gap-1">
              {THEMES.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={account.theme === id}
                  onClick={() => account.chooseTheme(id)}
                  className={`${buttonClasses(account.theme === id ? "secondary" : "ghost", "md")} min-w-0`}
                >
                  <span className="truncate">{t(`themes.${id}`)}</span>
                </button>
              ))}
            </div>
          </div>
          <button type="button" onClick={account.signOutNow} disabled={account.pending} className="flex min-h-12 items-center gap-3 rounded-md px-3 text-left text-md text-fg hover:bg-hover">
            <LogOut size={20} {...ICON} />
            {t("signOut")}
          </button>
        </div>
      </AppDialog>
    </>
  );
}
