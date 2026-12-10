import { getTranslations } from "next-intl/server";

import { LanguageSwitch } from "@/features/account/components/language-switch";
import { OfflineBanner } from "@/shared/ui/offline-banner";

/**
 * Sign-in, sign-up, invitations and the first organisation (04-screens §1):
 * one column (`max-w-dialog-sm`, set by each page; sign-in adds the demo
 * panel beside it), no hero, no cards. No i18n provider: client components get
 * their copy as props rendered on the server. Links are plain `<a>`: these
 * entry pages gain nothing from client-side navigation, and next/link with its
 * prefetching would push them over their 160 KiB JavaScript ceiling
 * (architecture §11.1, ADR 0016).
 */
export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const t = await getTranslations("Common");
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between gap-4 px-4 pt-4 md:px-6 md:pt-6">
        <p className="text-lg font-semibold text-fg">Kmen</p>
        <LanguageSwitch />
      </header>
      <OfflineBanner message={t("offline")} />
      <main id="main" className="flex-1 px-4 pt-8 pb-12 md:px-6 md:pt-16 xl:px-24">
        {children}
      </main>
    </div>
  );
}
