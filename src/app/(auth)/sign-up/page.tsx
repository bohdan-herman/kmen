import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { SignUpForm } from "@/features/account/components/sign-up-form";
import { signUpCopy } from "@/features/account/server/copy";
import { createFirstOrganizationAction } from "@/features/orgs/server/actions";
import { getRequestContext } from "@/server/auth/context";
import { requestIntl } from "@/i18n/intl";
import { getServerEnv } from "@/server/env";
import { safeNextPath } from "@/shared/auth/next-path";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Auth");
  return { title: `${t("signUpTitle")} · Kmen` };
}

export default async function SignUpPage({ searchParams }: PageProps<"/sign-up">) {
  const { next } = await searchParams;
  const target = typeof next === "string" ? safeNextPath(next) : null;
  if ((await getRequestContext()) !== null) {
    redirect(target ?? "/app");
  }
  const [t, intl] = await Promise.all([getTranslations("Auth"), requestIntl()]);
  return (
    <div className="flex max-w-dialog-sm flex-col gap-6">
      <h1 className="text-3xl font-semibold text-balance">{t("headline")}</h1>
      <section aria-labelledby="sign-up-title" className="flex flex-col gap-4">
        <h2 id="sign-up-title" className="text-lg font-semibold">
          {t("signUpTitle")}
        </h2>
        <SignUpForm
          copy={signUpCopy(intl)}
          locale={intl.locale}
          siteKey={getServerEnv().TURNSTILE_SITE_KEY}
          next={target}
          createOrganization={createFirstOrganizationAction}
        />
      </section>
      <p className="text-base text-fg-muted">
        {t("haveAccount")}{" "}
        <a href={target === null ? "/sign-in" : `/sign-in?next=${encodeURIComponent(target)}`} className={buttonClasses("link")}>
          {t("goToSignIn")}
        </a>
      </p>
    </div>
  );
}
