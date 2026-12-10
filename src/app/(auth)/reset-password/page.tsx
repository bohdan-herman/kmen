import { getTranslations } from "next-intl/server";

import { ResetPasswordForm } from "@/features/account/components/reset-password-form";
import { previewPasswordResetAction, resetPasswordAction } from "@/features/account/server/actions";
import { resetPasswordCopy } from "@/features/account/server/copy";
import { requestIntl } from "@/i18n/intl";

export async function generateMetadata() {
  const t = await getTranslations("Reset");
  return { title: `${t("title")} · Kmen`, referrer: "no-referrer" as const, robots: { index: false } };
}

/**
 * A password reset link issued by an organisation owner (04-screens §11.1,
 * ADR 0017). The token is in the fragment, so this page renders the same for
 * everyone; the form asks the server about the link after hydration.
 */
export default async function ResetPasswordPage() {
  const [t, intl] = await Promise.all([getTranslations("Reset"), requestIntl()]);
  return (
    <div className="flex max-w-dialog-sm flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <ResetPasswordForm copy={resetPasswordCopy(intl)} preview={previewPasswordResetAction} reset={resetPasswordAction} />
    </div>
  );
}
