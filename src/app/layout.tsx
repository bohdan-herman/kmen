import "./globals.css";

import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { getLocale, getTranslations } from "next-intl/server";

import { LocaleProvider } from "@/i18n/locale-context";
import { THEME_COOKIE, themeOf } from "@/shared/theme";

// Subsets cover Czech (Latin Extended-A); self-hosted by next/font (01 §4).
const plexSans = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  weight: "variable",
  variable: "--font-plex-sans",
  display: "swap",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  return { title: "Kmen", description: t("description") };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Every page renders per request: the CSP nonce set by proxy.ts must reach
  // Next's script tags (ADR 0015).
  await connection();
  const [locale, t, requestHeaders, cookieStore] = await Promise.all([getLocale(), getTranslations("Common"), headers(), cookies()]);
  // An explicit theme is rendered on the server (02 §2.1); "system" leaves it to prefers-color-scheme.
  const theme = themeOf(cookieStore.get(THEME_COOKIE)?.value);

  return (
    <html lang={locale} data-theme={theme === "system" ? undefined : theme} className={`${plexSans.variable} ${plexMono.variable}`}>
      <head>
        {/* React Aria injects a <style> for touch handling and reads its nonce from here (ADR 0015). */}
        <meta property="csp-nonce" nonce={requestHeaders.get("x-nonce") ?? undefined} />
      </head>
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2 focus:shadow-popover"
        >
          {t("skipToContent")}
        </a>
        {/* No i18n provider here: entry pages pass copy as props; the app area has its own provider (ADR 0016). */}
        <LocaleProvider locale={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
