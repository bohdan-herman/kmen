import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { SignInForm } from "@/features/account/components/sign-in-form";
import { signInCopy } from "@/features/account/server/copy";
import { DemoPanel } from "@/features/demo/components/demo-panel";
import { demoSignInProblem } from "@/features/demo/schemas";
import { requestIntl } from "@/i18n/intl";
import { getRequestContext } from "@/server/auth/context";
import { getServerEnv } from "@/server/env";
import { safeNextPath } from "@/shared/auth/next-path";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Auth");
  return { title: `${t("signInTitle")} · Kmen` };
}

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { next, demo } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : null);
  if ((await getRequestContext()) !== null) {
    redirect(target);
  }
  const [t, intl] = await Promise.all([getTranslations("Auth"), requestIntl()]);
  const signUpHref = target === "/app" ? "/sign-up" : `/sign-up?next=${encodeURIComponent(target)}`;
  // The demo panel appears once the demo accounts can exist (DEMO_ACCOUNT_PASSWORD, ADR 0019).
  const demoEnabled = getServerEnv().DEMO_ACCOUNT_PASSWORD !== undefined;
  return (
    <div className="flex flex-col gap-10 lg:grid lg:grid-cols-5 lg:items-start lg:gap-12">
      <div className="flex max-w-dialog-sm flex-col gap-6 lg:col-span-2">
        <h1 className="text-3xl font-semibold text-balance">{t("headline")}</h1>
        <section aria-labelledby="sign-in-title" className="flex flex-col gap-4">
          <h2 id="sign-in-title" className="text-lg font-semibold">
            {t("signInTitle")}
          </h2>
          <SignInForm next={target} copy={signInCopy(intl)} />
        </section>
        <p className="text-base text-fg-muted">
          {t("noAccount")}{" "}
          <a href={signUpHref} className={buttonClasses("link")}>
            {t("createAccount")}
          </a>
        </p>
        <p className="text-sm text-fg-muted">{t("forgotPassword")}</p>
      </div>
      {demoEnabled ? (
        <div className="max-w-dialog-sm lg:col-span-2 lg:col-start-4">
          <DemoPanel problem={demoSignInProblem(demo)} turnstile={{ siteKey: getServerEnv().TURNSTILE_SITE_KEY, language: intl.locale }} />
        </div>
      ) : null}
    </div>
  );
}
