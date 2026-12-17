import "server-only";

import { createTranslator } from "next-intl";

import { type IntlSource, perCount, placeholders } from "@/i18n/intl";
import { PASSWORD_MIN_LENGTH } from "@/shared/auth/password-policy";

import type { ResetPasswordCopy } from "../components/reset-password-form";
import type { SignInCopy } from "../components/sign-in-form";
import type { SignUpCopy } from "../components/sign-up-form";

/** The sign-up form's fields: name, organisation, e-mail, password. */
const SIGN_UP_FIELD_COUNT = 4;

export function signInCopy({ locale, messages }: IntlSource): SignInCopy {
  const t = createTranslator({ locale, messages, namespace: "Auth" });
  const tc = createTranslator({ locale, messages, namespace: "Common" });
  return {
    email: t("email"),
    password: t("password"),
    showPassword: t("showPassword"),
    hidePassword: t("hidePassword"),
    signIn: t("signIn"),
    signingIn: t("signingIn"),
    emailInvalid: t("emailInvalid"),
    required: t("required"),
    wrongCredentials: t("wrongCredentials"),
    rateLimited: t("rateLimited", placeholders("seconds")),
    unavailable: t("unavailable"),
    statusCode: tc("statusCode", placeholders("code")),
    offlineReason: tc("offlineReason"),
  };
}

export function signUpCopy({ locale, messages }: IntlSource): SignUpCopy {
  const t = createTranslator({ locale, messages, namespace: "Auth" });
  const tc = createTranslator({ locale, messages, namespace: "Common" });
  return {
    name: t("name"),
    orgName: t("orgName"),
    email: t("email"),
    password: t("password"),
    orgNameDescription: t("orgNameDescription"),
    showPassword: t("showPassword"),
    hidePassword: t("hidePassword"),
    signUp: t("signUp"),
    signingUp: t("signingUp"),
    verifying: t("verifying"),
    nameInvalid: t("nameInvalid"),
    orgNameInvalid: t("orgNameInvalid"),
    emailInvalid: t("emailInvalid"),
    required: t("required"),
    passwordLength: t("passwordLength"),
    passwordBreached: t("passwordBreached"),
    passwordTooShort: t("passwordTooShort", placeholders("count")),
    passwordCounter: perCount(PASSWORD_MIN_LENGTH, (count) => t("passwordCounter", { count })),
    errorSummary: perCount(SIGN_UP_FIELD_COUNT, (count) => t("errorSummary", { count })),
    rateLimited: t("rateLimited", placeholders("seconds")),
    duplicateEmail: t("duplicateEmail"),
    turnstileFailed: t("turnstileFailed"),
    unavailable: t("unavailable"),
    offlineReason: tc("offlineReason"),
  };
}

export function resetPasswordCopy({ locale, messages }: IntlSource): ResetPasswordCopy {
  const t = createTranslator({ locale, messages, namespace: "Reset" });
  const ta = createTranslator({ locale, messages, namespace: "Auth" });
  const tc = createTranslator({ locale, messages, namespace: "Common" });
  return {
    checking: t("checking"),
    invalid: t("invalid"),
    account: t("account", placeholders("email")),
    password: t("password"),
    showPassword: ta("showPassword"),
    hidePassword: ta("hidePassword"),
    passwordLength: ta("passwordLength"),
    passwordCounter: perCount(PASSWORD_MIN_LENGTH, (count) => ta("passwordCounter", { count })),
    passwordTooShort: ta("passwordTooShort", placeholders("count")),
    passwordBreached: ta("passwordBreached"),
    submit: t("submit"),
    submitting: t("submitting"),
    rateLimited: ta("rateLimited", placeholders("seconds")),
    unavailable: tc("unavailable"),
    done: t("done"),
    signIn: t("signIn"),
    offlineReason: tc("offlineReason"),
  };
}
