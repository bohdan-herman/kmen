"use client";

import { ChevronsUpDown, Languages, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { Button, MenuTrigger } from "react-aria-components";

import { Avatar } from "@/shared/ui/avatar";
import { MenuEntry, MenuPopover } from "@/shared/ui/menu";
import { ICON } from "@/shared/ui/styles";

interface UserMenuProps {
  name: string;
  email: string;
  signOut: () => Promise<void>;
  setLocale: (form: FormData) => Promise<void>;
  /** Avatar only (rail and phone top bar). */
  compact?: boolean;
}

/** User menu (03 §25.1): language and sign-out; theme and density arrive with Settings › Profile. */
export function UserMenu({ name, email, signOut, setLocale, compact = false }: UserMenuProps) {
  const t = useTranslations("Shell");
  const locale = useLocale();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const otherLocale = locale === "cs" ? "en" : "cs";

  function onAction(key: React.Key) {
    startTransition(async () => {
      if (key === "sign-out") {
        await signOut();
        return;
      }
      const form = new FormData();
      form.set("locale", otherLocale);
      await setLocale(form);
      router.refresh();
    });
  }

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
        <MenuEntry id="locale" onAction={() => onAction("locale")} textValue={otherLocale === "en" ? "English" : "Čeština"}>
          <Languages size={16} {...ICON} className="shrink-0" />
          <span lang={otherLocale}>{otherLocale === "en" ? "English" : "Čeština"}</span>
        </MenuEntry>
        <MenuEntry id="sign-out" onAction={() => onAction("sign-out")} textValue={t("signOut")}>
          <LogOut size={16} {...ICON} className="shrink-0" />
          {t("signOut")}
        </MenuEntry>
      </MenuPopover>
    </MenuTrigger>
  );
}
