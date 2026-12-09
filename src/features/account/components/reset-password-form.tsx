"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";

import type { Result } from "@/server/errors";
import { isBreachedPassword, missingPasswordCharacters, PASSWORD_MAX_LENGTH } from "@/shared/auth/password-policy";
import { counted, type CountedCopy, fill } from "@/shared/i18n/copy";
import { buttonClasses } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import type { PasswordResetPreviewDto } from "../server/password-reset";
import { FormMessage, PasswordField } from "./fields";
import { useCountdown } from "./use-countdown";

/** Rendered on the server (src/features/account/server/copy.ts); `{…}` placeholders are filled here. */
export interface ResetPasswordCopy {
  checking: string;
  invalid: string;
  /** `{email}` */
  account: string;
  password: string;
  showPassword: string;
  hidePassword: string;
  passwordLength: string;
  /** Per count of missing characters. */
  passwordCounter: CountedCopy;
  /** `{count}` */
  passwordTooShort: string;
  passwordBreached: string;
  submit: string;
  submitting: string;
  /** `{seconds}` */
  rateLimited: string;
  unavailable: string;
  done: string;
  signIn: string;
  offlineReason: string;
}

interface ResetPasswordFormProps {
  copy: ResetPasswordCopy;
  preview: (token: unknown) => Promise<Result<PasswordResetPreviewDto>>;
  reset: (input: unknown) => Promise<Result<null>>;
}

type Phase = { kind: "checking" } | { kind: "invalid" } | { kind: "failed" } | { kind: "ready"; email: string } | { kind: "done" };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The public page of a password reset link (ADR 0017). The token arrives in
 * the URL fragment, which browsers never send to a server; it is read once,
 * removed from the address bar and history, and posted only in server-action
 * bodies. Unknown, used and expired links all read the same.
 */
export function ResetPasswordForm({ copy, preview, reset }: ResetPasswordFormProps) {
  const online = useOnline();
  const countdown = useCountdown();
  // A ref survives the development double-run of effects, which would
  // otherwise find the fragment already removed.
  const token = useRef<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [breached, setBreached] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    token.current ??= window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    const current = token.current;
    if (!TOKEN.test(current)) {
      setPhase({ kind: "invalid" });
      return undefined;
    }
    let active = true;
    preview(current).then(
      (result) => {
        if (active) {
          setPhase(!result.ok ? { kind: "failed" } : result.value.status === "valid" ? { kind: "ready", email: result.value.email } : { kind: "invalid" });
        }
      },
      () => active && setPhase({ kind: "failed" }),
    );
    return () => {
      active = false;
    };
  }, [preview]);

  const missing = missingPasswordCharacters(password);
  const error = breached ? copy.passwordBreached : submitted && missing > 0 ? fill(copy.passwordTooShort, { count: missing }) : undefined;
  const description = error !== undefined ? undefined : password === "" ? copy.passwordLength : missing > 0 ? counted(copy.passwordCounter, missing) : undefined;
  const blocked = !online || countdown.seconds > 0;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("new-password") ?? "");
    setPassword(typed);
    setSubmitted(true);
    const isBreached = isBreachedPassword(typed);
    setBreached(isBreached);
    if (pending || blocked || isBreached || missingPasswordCharacters(typed) > 0 || token.current === null) {
      return;
    }
    setPending(true);
    const result = await reset({ token: token.current, password: typed }).catch(() => null);
    setPending(false);
    if (result?.ok === true) {
      setPhase({ kind: "done" });
    } else if (result?.code === "RESET_LINK_INVALID") {
      setPhase({ kind: "invalid" });
    } else if (result?.code === "RATE_LIMITED") {
      countdown.start(60);
    } else if (result?.code === "VALIDATION" && result.fieldErrors?.password?.includes("breached") === true) {
      setBreached(true);
    } else {
      setPhase({ kind: "failed" });
    }
  }

  if (phase.kind === "checking") {
    return (
      <p role="status" className="text-md text-fg-muted">
        {copy.checking}
      </p>
    );
  }
  if (phase.kind === "invalid" || phase.kind === "failed" || phase.kind === "done") {
    const message = phase.kind === "invalid" ? copy.invalid : phase.kind === "failed" ? copy.unavailable : copy.done;
    return (
      <div className="flex flex-col gap-4">
        <p role={phase.kind === "done" ? "status" : "alert"} className="max-w-prose text-md">
          {message}
        </p>
        <p>
          <a href="/sign-in" className={phase.kind === "done" ? buttonClasses("primary", "md") : buttonClasses("link")}>
            {copy.signIn}
          </a>
        </p>
      </div>
    );
  }

  return (
    <form method="post" noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4">
      <p className="text-md text-fg-muted">{fill(copy.account, { email: phase.email })}</p>
      {/* Lets password managers file the new password under the right account. */}
      <input type="email" name="username" autoComplete="username" value={phase.email} readOnly hidden />
      {countdown.seconds > 0 ? <FormMessage>{fill(copy.rateLimited, { seconds: countdown.seconds })}</FormMessage> : null}
      <PasswordField
        id="new-password"
        label={copy.password}
        name="new-password"
        autoComplete="new-password"
        autoFocus
        maxLength={PASSWORD_MAX_LENGTH}
        description={description}
        error={error}
        onChange={(event) => {
          setPassword(event.target.value);
          setBreached(false);
        }}
        onBlur={() => setBreached(isBreachedPassword(password))}
        showLabel={copy.showPassword}
        hideLabel={copy.hidePassword}
      />
      <button
        type="submit"
        className={`${buttonClasses("primary", "md")} w-full md:w-auto md:self-start`}
        aria-busy={pending}
        disabled={blocked}
        aria-describedby={online ? undefined : "offline-reason"}
      >
        {copy.submit}
      </button>
      {online ? null : (
        <p id="offline-reason" className="text-sm text-fg-muted">
          {copy.offlineReason}
        </p>
      )}
      <p role="status" className="sr-only">
        {pending ? copy.submitting : ""}
      </p>
    </form>
  );
}
