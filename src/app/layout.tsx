import "./globals.css";

import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { headers } from "next/headers";
import { connection } from "next/server";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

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
  const [locale, messages, t, requestHeaders] = await Promise.all([getLocale(), getMessages(), getTranslations("Common"), headers()]);

  return (
    <html lang={locale} className={`${plexSans.variable} ${plexMono.variable}`}>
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
        {/* Client Components get only the namespaces they use. */}
        <NextIntlClientProvider messages={{ Error: messages.Error }}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
