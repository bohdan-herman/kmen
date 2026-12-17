import "server-only";

import { createTranslator } from "next-intl";

import { type IntlSource, placeholders } from "@/i18n/intl";

import type { AcceptInvitationCopy } from "../components/accept-invitation";
import type { CreateOrganizationCopy } from "../components/create-organization-form";
import type { InvitationGateCopy } from "../components/invitation-gate";

export function acceptInvitationCopy({ locale, messages }: IntlSource): AcceptInvitationCopy {
  const t = createTranslator({ locale, messages, namespace: "Invite" });
  const tc = createTranslator({ locale, messages, namespace: "Common" });
  return { accept: t("accept"), accepting: t("accepting"), used: t("used"), offlineReason: tc("offlineReason") };
}

/** The invitation page; templates keep their `{…}` placeholders and `<tag>`s for the client. */
export function invitationGateCopy(intl: IntlSource, signedIn: boolean): InvitationGateCopy {
  const { locale, messages } = intl;
  const t = createTranslator({ locale, messages, namespace: "Invite" });
  const ta = createTranslator({ locale, messages, namespace: "Auth" });
  return {
    checking: t("checking"),
    invitation: t.raw("invitation") as string,
    invitationAdvisor: t.raw("invitationAdvisor") as string,
    invitationNoInviter: t.raw("invitationNoInviter") as string,
    roles: { owner: t("roles.owner"), manager: t("roles.manager"), advisor: t("roles.advisor") },
    expired: t("expired", placeholders("date")),
    used: t("used"),
    invalid: t("invalid"),
    unavailable: t("unavailable"),
    leave: signedIn ? t("goToApp") : ta("signIn"),
    accept: acceptInvitationCopy(intl),
  };
}

export function createOrganizationCopy({ locale, messages }: IntlSource): CreateOrganizationCopy {
  const t = createTranslator({ locale, messages, namespace: "NewOrganization" });
  const tc = createTranslator({ locale, messages, namespace: "Common" });
  return {
    name: t("name"),
    nameInvalid: t("nameInvalid"),
    failed: t("failed"),
    limit: t("limit"),
    submit: t("submit"),
    submitting: t("submitting"),
    offlineReason: tc("offlineReason"),
  };
}
