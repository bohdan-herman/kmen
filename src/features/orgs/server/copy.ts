import "server-only";

import { createTranslator } from "next-intl";

import type { IntlSource } from "@/i18n/intl";

import type { AcceptInvitationCopy } from "../components/accept-invitation";
import type { CreateOrganizationCopy } from "../components/create-organization-form";

export function acceptInvitationCopy({ locale, messages }: IntlSource): AcceptInvitationCopy {
  const t = createTranslator({ locale, messages, namespace: "Invite" });
  const tc = createTranslator({ locale, messages, namespace: "Common" });
  return { accept: t("accept"), accepting: t("accepting"), used: t("used"), offlineReason: tc("offlineReason") };
}

export function createOrganizationCopy({ locale, messages }: IntlSource): CreateOrganizationCopy {
  const t = createTranslator({ locale, messages, namespace: "NewOrganization" });
  const tc = createTranslator({ locale, messages, namespace: "Common" });
  return {
    name: t("name"),
    nameInvalid: t("nameInvalid"),
    failed: t("failed"),
    submit: t("submit"),
    submitting: t("submitting"),
    offlineReason: tc("offlineReason"),
  };
}
