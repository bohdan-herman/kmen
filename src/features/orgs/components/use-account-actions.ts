"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState, useTransition } from "react";

import type { Theme } from "@/shared/theme";

export interface AccountActions {
  signOut: () => Promise<void>;
  setLocale: (form: FormData) => Promise<void>;
  setTheme: (form: FormData) => Promise<void>;
  /** The theme the server rendered (cookie), so the menu can mark it. */
  theme: Theme;
}

/**
 * Language, theme and sign-out, shared by the user menu and the phone
 * "Více" sheet so both behave the same.
 */
export function useAccountActions({ signOut, setLocale, setTheme, theme: rendered }: AccountActions) {
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [theme, setChosen] = useState<Theme>(rendered);
  const otherLocale = locale === "cs" ? "en" : "cs";

  function switchLocale() {
    startTransition(async () => {
      const form = new FormData();
      form.set("locale", otherLocale);
      await setLocale(form);
      router.refresh();
    });
  }

  /** Applies the theme at once on this page, then stores it for the next requests. */
  function chooseTheme(next: Theme) {
    setChosen(next);
    if (next === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = next;
    }
    startTransition(async () => {
      const form = new FormData();
      form.set("theme", next);
      await setTheme(form);
    });
  }

  function signOutNow() {
    startTransition(async () => {
      await signOut();
    });
  }

  return { otherLocale, otherLocaleName: otherLocale === "en" ? "English" : "Čeština", switchLocale, theme, chooseTheme, signOutNow, pending };
}
