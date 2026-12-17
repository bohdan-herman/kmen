import { getTranslations } from "next-intl/server";

import { SignInForm } from "@/features/account/components/sign-in-form";
import { switchAccountAction } from "@/features/account/server/actions";
import { signInCopy } from "@/features/account/server/copy";
import { InvitationGate } from "@/features/orgs/components/invitation-gate";
import { acceptInvitationAction, previewInvitationAction } from "@/features/orgs/server/actions";
import { invitationGateCopy } from "@/features/orgs/server/copy";
import { requestIntl } from "@/i18n/intl";
import { getRequestContext } from "@/server/auth/context";
import { INVITATION_PATH } from "@/shared/auth/next-path";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Invite");
  return { title: `${t("title")} · Kmen`, referrer: "no-referrer" as const, robots: { index: false } };
}

/**
 * Invitation accept (04-screens §1): who invites you, where, as what — then
 * sign in or sign up and accept. The token is in the fragment (T-AUTH-05,
 * ADR 0017 pattern), so this page renders the same for everyone and the gate
 * asks the server about the link after hydration.
 */
export default async function InvitePage() {
  const [user, t, ta, intl] = await Promise.all([
    getRequestContext(),
    getTranslations("Invite"),
    getTranslations("Auth"),
    requestIntl(),
  ]);

  return (
    <div className="flex max-w-dialog-sm flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <InvitationGate
        copy={invitationGateCopy(intl, user !== null)}
        locale={intl.locale}
        signedIn={user !== null}
        preview={previewInvitationAction}
        accept={acceptInvitationAction}
        signIn={
          <section aria-labelledby="invite-sign-in" className="flex flex-col gap-4">
            <h2 id="invite-sign-in" className="text-md text-fg-muted">
              {t("signInFirst")}
            </h2>
            <SignInForm next={INVITATION_PATH} copy={signInCopy(intl)} />
            <p className="text-base text-fg-muted">
              {ta("noAccount")}{" "}
              <a href={`/sign-up?next=${encodeURIComponent(INVITATION_PATH)}`} className={buttonClasses("link")}>
                {ta("createAccount")}
              </a>
            </p>
          </section>
        }
        account={
          user === null ? null : (
            <form action={switchAccountAction} className="flex flex-wrap items-baseline gap-x-1 text-sm text-fg-muted">
              <input type="hidden" name="next" value={INVITATION_PATH} />
              <span>{t("signedInAs", { email: user.email })}</span>
              <span>{t("notYou")}</span>
              <button type="submit" className={buttonClasses("link")}>
                {t("switchAccount")}
              </button>
            </form>
          )
        }
      />
    </div>
  );
}
