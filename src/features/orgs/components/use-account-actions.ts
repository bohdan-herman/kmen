"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useTransition } from "react";

export interface AccountActions {
  signOut: () => Promise<void>;
  setLocale: (form: FormData) => Promise<void>;
}

/**
 * Language switch and sign-out, shared by the user menu and the phone
 * "Více" sheet so both behave the same.
 */
export function useAccountActions({ signOut, setLocale }: AccountActions) {
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const otherLocale = locale === "cs" ? "en" : "cs";

  function switchLocale() {
    startTransition(async () => {
      const form = new FormData();
      form.set("locale", otherLocale);
      await setLocale(form);
      router.refresh();
    });
  }

  function signOutNow() {
    startTransition(async () => {
      await signOut();
    });
  }

  return { otherLocale, otherLocaleName: otherLocale === "en" ? "English" : "Čeština", switchLocale, signOutNow, pending };
}
