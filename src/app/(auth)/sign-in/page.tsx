import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { SignInForm } from "@/features/account/components/sign-in-form";
import { getRequestContext } from "@/server/auth/context";
import { safeNextPath } from "@/shared/auth/next-path";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Auth");
  return { title: `${t("signInTitle")} · Kmen` };
}

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { next } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : null);
  if ((await getRequestContext()) !== null) {
    redirect(target);
  }
  const t = await getTranslations("Auth");
  const signUpHref = target === "/app" ? "/sign-up" : `/sign-up?next=${encodeURIComponent(target)}`;
  return (
    <>
      <h1 className="text-3xl font-semibold">{t("headline")}</h1>
      <section aria-labelledby="sign-in-title" className="flex flex-col gap-4">
        <h2 id="sign-in-title" className="text-lg font-semibold">
          {t("signInTitle")}
        </h2>
        <SignInForm next={target} />
      </section>
      <p className="text-base text-fg-muted">
        {t("noAccount")}{" "}
        <a href={signUpHref} className={buttonClasses("link")}>
          {t("createAccount")}
        </a>
      </p>
      <p className="text-sm text-fg-muted">{t("forgotPassword")}</p>
    </>
  );
}
