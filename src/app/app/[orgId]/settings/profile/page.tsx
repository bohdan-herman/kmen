import { getTranslations } from "next-intl/server";

import { ChangePasswordForm } from "@/features/account/components/change-password-form";
import { LanguageSwitch } from "@/features/account/components/language-switch";
import { loadShell } from "@/features/orgs/server/organizations";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

export async function generateMetadata() {
  const t = await getTranslations("Profile");
  return { title: `${t("title")} · Kmen` };
}

/** Settings › Profile (04-screens §11): language and password; theme and density come later. */
export default async function ProfilePage({ params }: PageProps<"/app/[orgId]/settings/profile">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings/profile`);
  const [{ profile }, t] = await Promise.all([loadShell(getDb(), member), getTranslations("Profile")]);
  return (
    <div className="flex max-w-form flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-fg-muted">
          {profile.displayName} · {profile.email}
        </p>
      </div>
      <section aria-labelledby="language-title" className="flex flex-col gap-2">
        <h2 id="language-title" className="text-lg font-semibold">
          {t("language")}
        </h2>
        <p className="text-sm text-fg-muted">{t("languageDescription")}</p>
        <LanguageSwitch />
      </section>
      <section aria-labelledby="password-title" className="flex flex-col gap-4">
        <h2 id="password-title" className="text-lg font-semibold">
          {t("passwordTitle")}
        </h2>
        <ChangePasswordForm isDemo={profile.isDemo} />
      </section>
    </div>
  );
}
