"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useRef, useState } from "react";

import { toAsciiEmail } from "@/shared/auth/email";
import { buttonClasses } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";
import { useOnline } from "@/shared/ui/use-online";

import { postAuth } from "./auth-client";
import { FormMessage, PasswordField, TextField } from "./fields";
import { useCountdown } from "./use-countdown";

type Problem = { kind: "wrong" } | { kind: "email" } | { kind: "unavailable"; status: number | null };

function emailError(value: string, invalid: string, required: string): string | undefined {
  if (value.trim() === "") {
    return required;
  }
  return /^[^\s@]+@[^\s@]+$/.test(value.trim()) ? undefined : invalid;
}

/** Sign-in (04-screens §1) with every state: validation, pending, wrong credentials, rate limit, offline, outage. */
export function SignInForm({ next }: { next: string }) {
  const t = useTranslations("Auth");
  const tc = useTranslations("Common");
  const online = useOnline();
  const hydrated = useHydrated();
  const countdown = useCountdown();
  const passwordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const emailMessage =
    problem?.kind === "email" ? t("emailInvalid") : emailTouched || submitted ? emailError(email, t("emailInvalid"), t("required")) : undefined;
  const passwordMessage = submitted && password === "" ? t("required") : undefined;
  const blocked = !online || countdown.seconds > 0;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Inputs are uncontrolled, so text typed before hydration is kept; the
    // form is the source of truth at submit time.
    const form = new FormData(event.currentTarget);
    const typedEmail = String(form.get("email") ?? "");
    const typedPassword = String(form.get("password") ?? "");
    setEmail(typedEmail);
    setPassword(typedPassword);
    setSubmitted(true);
    if (pending || blocked || emailError(typedEmail, "x", "x") !== undefined || typedPassword === "") {
      return;
    }
    setPending(true);
    setProblem(null);
    const outcome = await postAuth("/sign-in/email", { email: toAsciiEmail(typedEmail), password: typedPassword, rememberMe: true });
    if (outcome.kind === "ok") {
      window.location.assign(next);
      return;
    }
    setPending(false);
    if (outcome.kind === "error" && outcome.status === 401) {
      if (passwordRef.current !== null) {
        passwordRef.current.value = "";
      }
      setPassword("");
      setSubmitted(false);
      setProblem({ kind: "wrong" });
      passwordRef.current?.focus();
    } else if (outcome.kind === "error" && outcome.status === 429) {
      countdown.start(outcome.retryAfterSeconds ?? 60);
    } else if (outcome.kind === "error" && outcome.code === "INVALID_EMAIL") {
      setProblem({ kind: "email" });
    } else {
      setProblem({ kind: "unavailable", status: outcome.kind === "error" ? outcome.status : null });
    }
  }

  return (
    <form method="post" noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4" aria-describedby="sign-in-status">
      {countdown.seconds > 0 ? <FormMessage>{t("rateLimited", { seconds: countdown.seconds })}</FormMessage> : null}
      {problem?.kind === "wrong" ? <FormMessage>{t("wrongCredentials")}</FormMessage> : null}
      {problem?.kind === "unavailable" ? (
        <FormMessage detail={problem.status === null ? undefined : tc("statusCode", { code: problem.status })}>{t("unavailable")}</FormMessage>
      ) : null}
      <TextField
        id="email"
        label={t("email")}
        type="email"
        name="email"
        autoComplete="username"
        inputMode="email"
        spellCheck={false}
        autoFocus
        required
        onChange={(event) => {
          setEmail(event.target.value);
          if (problem?.kind === "email") {
            setProblem(null);
          }
        }}
        onBlur={() => setEmailTouched(email !== "")}
        error={emailMessage}
      />
      <PasswordField
        ref={passwordRef}
        id="password"
        label={t("password")}
        name="password"
        autoComplete="current-password"
        required
        onChange={(event) => setPassword(event.target.value)}
        error={passwordMessage}
        showLabel={t("showPassword")}
        hideLabel={t("hidePassword")}
      />
      <button
        type="submit"
        className={`${buttonClasses("primary", "md")} w-full md:w-auto md:self-start`}
        aria-busy={pending}
        disabled={blocked || !hydrated}
        aria-describedby={online ? undefined : "offline-reason"}
      >
        {t("signIn")}
      </button>
      {online ? null : (
        <p id="offline-reason" className="text-sm text-fg-muted">
          {tc("offlineReason")}
        </p>
      )}
      <p id="sign-in-status" role="status" className="sr-only">
        {pending ? t("signingIn") : ""}
      </p>
    </form>
  );
}
