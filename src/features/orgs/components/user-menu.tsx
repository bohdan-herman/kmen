"use client";

import { ChevronsUpDown, Languages, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button, MenuTrigger } from "react-aria-components";

import { Avatar } from "@/shared/ui/avatar";
import { MenuDivider, MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { ICON } from "@/shared/ui/styles";

import { useAccountActions } from "./use-account-actions";

export interface MenuLink {
  href: string;
  label: string;
  icon: ReactNode;
}

interface UserMenuProps {
  name: string;
  email: string;
  signOut: () => Promise<void>;
  setLocale: (form: FormData) => Promise<void>;
  /** Avatar only (rail and phone top bar). */
  compact?: boolean;
  /** Destinations the phone tab bar has no room for (advisors, 03 §25.3). */
  links?: MenuLink[];
}

/** User menu (03 §25.1): language and sign-out; on an advisor's phone also the destinations outside the tab bar. */
export function UserMenu({ name, email, signOut, setLocale, compact = false, links = [] }: UserMenuProps) {
  const t = useTranslations("Shell");
  const router = useRouter();
  const account = useAccountActions({ signOut, setLocale });

  return (
    <MenuTrigger>
      <Button
        className="flex min-h-(--k-control-lg) min-w-(--k-control-lg) items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-hover data-pressed:bg-pressed"
      >
        <Avatar name={name} labelled={compact} />
        {compact ? (
          <span className="sr-only">
            {" "}
            — {t("userMenu")}: {name}
          </span>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate text-base text-fg">
              <span className="sr-only">{t("userMenu")}: </span>
              {name}
            </span>
            <ChevronsUpDown size={16} {...ICON} className="shrink-0 text-fg-subtle" />
          </>
        )}
      </Button>
      <MenuPopover label={t("userMenu")} header={<span className="block truncate">{email}</span>}>
        {links.map((link) => (
          <MenuEntry key={link.href} id={link.href} onAction={() => router.push(link.href)} textValue={link.label}>
            {link.icon}
            {link.label}
          </MenuEntry>
        ))}
        {links.length > 0 ? <MenuDivider /> : null}
        <MenuEntry id="locale" onAction={account.switchLocale} textValue={account.otherLocaleName}>
          <Languages size={16} {...ICON} className="shrink-0" />
          <span lang={account.otherLocale}>{account.otherLocaleName}</span>
        </MenuEntry>
        <MenuEntry id="sign-out" onAction={account.signOutNow} textValue={t("signOut")}>
          <LogOut size={16} {...ICON} className="shrink-0" />
          {t("signOut")}
        </MenuEntry>
      </MenuPopover>
    </MenuTrigger>
  );
}
