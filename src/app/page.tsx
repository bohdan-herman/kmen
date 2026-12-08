import { getTranslations } from "next-intl/server";

export default async function HomePage() {
  const t = await getTranslations("Home");

  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-prose flex-col justify-center gap-3 px-4 py-12 md:px-6">
      <h1 className="text-3xl font-semibold">Kmen</h1>
      <p className="text-md text-fg-muted">{t("lead")}</p>
      <p className="text-sm text-fg-subtle">{t("status")}</p>
    </main>
  );
}
