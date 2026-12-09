import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { SignInForm } from "@/features/account/components/sign-in-form";
import { switchAccountAction } from "@/features/account/server/actions";
import { signInCopy } from "@/features/account/server/copy";
import { AcceptInvitation } from "@/features/orgs/components/accept-invitation";
import { acceptInvitationAction } from "@/features/orgs/server/actions";
import { acceptInvitationCopy } from "@/features/orgs/server/copy";
import { previewInvitation } from "@/features/orgs/server/invitations";
import { getRequestContext } from "@/server/auth/context";
import { requestIntl } from "@/i18n/intl";
import { getDb } from "@/server/db/client";
import { formatDate } from "@/shared/format";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Invite");
  return { title: `${t("title")} · Kmen`, referrer: "no-referrer" as const };
}

/** Names in font-medium; short ones never break, so "s.r.o." cannot start a line (04 §1). */
function nameTag(text: string) {
  return function NameTag(chunks: ReactNode) {
    return <span className={text.length < 40 ? "font-medium whitespace-nowrap" : "font-medium"}>{chunks}</span>;
  };
}

/** Invitation accept (04-screens §1): who invites you, where, as what — then sign in or sign up and accept. */
export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const [preview, user, t, ta, intl] = await Promise.all([
    previewInvitation(getDb(), token),
    getRequestContext(),
    getTranslations("Invite"),
    getTranslations("Auth"),
    requestIntl(),
  ]);
  const here = `/invite/${token}`;

  if (preview.status !== "valid") {
    const message =
      preview.status === "expired"
        ? t("expired", { date: formatDate(preview.expiresAt, intl.locale) })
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
  const tags = { orgName: nameTag(preview.orgName), advisorName: nameTag(preview.advisorName ?? "") };
  const sentence =
    preview.inviterName === null
      ? t.rich("invitationNoInviter", { org: preview.orgName, role, ...tags })
      : preview.advisorName === null
        ? t.rich("invitation", { inviter: preview.inviterName, org: preview.orgName, role, ...tags })
        : t.rich("invitationAdvisor", { inviter: preview.inviterName, org: preview.orgName, advisor: preview.advisorName, ...tags });

  return (
    <>
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="max-w-prose text-md">{sentence}</p>
      {user === null ? (
        <section aria-labelledby="invite-sign-in" className="flex flex-col gap-4">
          <h2 id="invite-sign-in" className="text-md text-fg-muted">
            {t("signInFirst")}
          </h2>
          <SignInForm next={here} copy={signInCopy(intl)} />
          <p className="text-base text-fg-muted">
            {ta("noAccount")}{" "}
            <a href={`/sign-up?next=${encodeURIComponent(here)}`} className={buttonClasses("link")}>
              {ta("createAccount")}
            </a>
          </p>
        </section>
      ) : (
        <section className="flex flex-col gap-3">
          <form action={switchAccountAction} className="flex flex-wrap items-baseline gap-x-1 text-sm text-fg-muted">
            <input type="hidden" name="next" value={here} />
            <span>{t("signedInAs", { email: user.email })}</span>
            <span>{t("notYou")}</span>
            <button type="submit" className={buttonClasses("link")}>
              {t("switchAccount")}
            </button>
          </form>
          <AcceptInvitation copy={acceptInvitationCopy(intl)} token={token} accept={acceptInvitationAction} />
        </section>
      )}
    </>
  );
}
