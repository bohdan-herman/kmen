"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";

import { isBreachedPassword, missingPasswordCharacters, PASSWORD_MAX_LENGTH } from "@/shared/auth/password-policy";
import { buttonClasses } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";
import { useOnline } from "@/shared/ui/use-online";

import { postAuth } from "./auth-client";
import { FormMessage, PasswordField } from "./fields";
import { useCountdown } from "./use-countdown";

type Outcome = "changed" | "wrong" | "demo" | "failed" | null;

/**
 * Change password while signed in (ADR 0006: the MVP's only password flow).
 * Other sessions are revoked. The demo account sees the reason instead.
 */
export function ChangePasswordForm({ isDemo }: { isDemo: boolean }) {
  const t = useTranslations("Profile");
  const ta = useTranslations("Auth");
  const tc = useTranslations("Common");
  const online = useOnline();
  const hydrated = useHydrated();
  const countdown = useCountdown();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  const missing = missingPasswordCharacters(next);
  const nextError =
    submitted && missing > 0 ? ta("passwordTooShort", { count: missing }) : submitted && isBreachedPassword(next) ? ta("passwordBreached") : undefined;

  if (isDemo) {
    return <p className="text-sm text-fg-muted">{t("demoLocked")}</p>;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const typedCurrent = String(form.get("current-password") ?? "");
    const typedNext = String(form.get("new-password") ?? "");
    setCurrent(typedCurrent);
    setNext(typedNext);
    setSubmitted(true);
    const firstInvalid =
      typedCurrent === "" ? "current-password" : missingPasswordCharacters(typedNext) > 0 || isBreachedPassword(typedNext) ? "new-password" : null;
    if (firstInvalid !== null) {
      // After the messages render, so the field is announced with its error (03 §2).
      requestAnimationFrame(() => document.getElementById(firstInvalid)?.focus());
      return;
    }
    if (pending) {
      return;
    }
    setPending(true);
    setOutcome(null);
    const result = await postAuth("/change-password", { currentPassword: typedCurrent, newPassword: typedNext, revokeOtherSessions: true });
    setPending(false);
    if (result.kind === "ok") {
      setOutcome("changed");
      formElement.reset();
      setCurrent("");
      setNext("");
      setSubmitted(false);
    } else if (result.kind === "error" && result.status === 429) {
      countdown.start(result.retryAfterSeconds ?? 60);
    } else if (result.kind === "error" && result.code === "DEMO_LOCKED") {
      setOutcome("demo");
    } else if (result.kind === "error" && (result.status === 400 || result.status === 401)) {
      setOutcome("wrong");
    } else {
      setOutcome("failed");
    }
  }

  return (
    <form method="post" noValidate onSubmit={(event) => void onSubmit(event)} className="flex max-w-form flex-col gap-4">
      {countdown.seconds > 0 ? <FormMessage>{ta("rateLimited", { seconds: countdown.seconds })}</FormMessage> : null}
      {outcome === "wrong" ? <FormMessage>{t("wrongPassword")}</FormMessage> : null}
      {outcome === "demo" ? <FormMessage>{t("demoLocked")}</FormMessage> : null}
      {outcome === "failed" ? <FormMessage>{t("failed")}</FormMessage> : null}
      <PasswordField
        id="current-password"
        name="current-password"
        label={t("currentPassword")}
        autoComplete="current-password"
        onChange={(event) => setCurrent(event.target.value)}
        error={submitted && current === "" ? ta("required") : undefined}
        showLabel={ta("showPassword")}
        hideLabel={ta("hidePassword")}
      />
      <PasswordField
        id="new-password"
        name="new-password"
        label={t("newPassword")}
        autoComplete="new-password"
        maxLength={PASSWORD_MAX_LENGTH}
        description={nextError === undefined ? ta("passwordLength") : undefined}
        onChange={(event) => setNext(event.target.value)}
        error={nextError}
        showLabel={ta("showPassword")}
        hideLabel={ta("hidePassword")}
      />
      <button
        type="submit"
        className={`${buttonClasses("secondary", "md")} self-start`}
        aria-busy={pending}
        disabled={!online || countdown.seconds > 0 || !hydrated}
      >
        {t("changePassword")}
      </button>
      {online ? null : <p className="text-sm text-fg-muted">{tc("offlineReason")}</p>}
      <p role="status" className={outcome === "changed" ? "text-sm text-success-text" : "sr-only"}>
        {pending ? t("changingPassword") : outcome === "changed" ? t("passwordChanged") : ""}
      </p>
    </form>
  );
}
