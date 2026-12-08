import { getFormatter, getTranslations } from "next-intl/server";

import { SignInForm } from "@/features/account/components/sign-in-form";
import { AcceptInvitation } from "@/features/orgs/components/accept-invitation";
import { acceptInvitationAction } from "@/features/orgs/server/actions";
import { previewInvitation } from "@/features/orgs/server/invitations";
import { getRequestContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Invite");
  return { title: `${t("title")} · Kmen`, referrer: "no-referrer" as const };
}

/** Invitation accept (04-screens §1): who invites you, where, as what — then sign in or sign up and accept. */
export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const [preview, user, t, ta, format] = await Promise.all([
    previewInvitation(getDb(), token),
    getRequestContext(),
    getTranslations("Invite"),
    getTranslations("Auth"),
    getFormatter(),
  ]);
  const here = `/invite/${token}`;

  if (preview.status !== "valid") {
    const message =
      preview.status === "expired"
        ? t("expired", { date: format.dateTime(preview.expiresAt, { day: "numeric", month: "numeric", year: "numeric" }) })
        : preview.status === "used"
          ? t("used")
          : t("invalid");
    return (
      <>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-md text-fg-muted">{message}</p>
        <p>
          <a href={user === null ? "/sign-in" : "/app"} className={buttonClasses("link")}>
            {user === null ? ta("signIn") : t("goToApp")}
          </a>
        </p>
      </>
    );
  }

  const role = t(`roles.${preview.role}`);
  const sentence =
    preview.inviterName === null
      ? t("invitationNoInviter", { org: preview.orgName, role })
      : preview.advisorName === null
        ? t("invitation", { inviter: preview.inviterName, org: preview.orgName, role })
        : t("invitationAdvisor", { inviter: preview.inviterName, org: preview.orgName, advisor: preview.advisorName });

  return (
    <>
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="max-w-prose text-md">{sentence}</p>
      {user === null ? (
        <section aria-labelledby="invite-sign-in" className="flex flex-col gap-4">
          <h2 id="invite-sign-in" className="text-md text-fg-muted">
            {t("signInFirst")}
          </h2>
          <SignInForm next={here} />
          <p className="text-base text-fg-muted">
            {ta("noAccount")}{" "}
            <a href={`/sign-up?next=${encodeURIComponent(here)}`} className={buttonClasses("link")}>
              {ta("createAccount")}
            </a>
          </p>
        </section>
      ) : (
        <section className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{t("signedInAs", { email: user.email })}</p>
          <AcceptInvitation token={token} accept={acceptInvitationAction} />
        </section>
      )}
    </>
  );
}
