"use client";

import { type FormEvent, useCallback, useRef, useState } from "react";

import type { Result } from "@/server/errors";
import { toAsciiEmail } from "@/shared/auth/email";
import { INVITATION_PATH } from "@/shared/auth/next-path";
import { isBreachedPassword, missingPasswordCharacters, PASSWORD_MAX_LENGTH } from "@/shared/auth/password-policy";
import { counted, type CountedCopy, fill } from "@/shared/i18n/copy";
import { buttonClasses } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";
import { useOnline } from "@/shared/ui/use-online";

import { postAuth } from "./auth-client";
import { FormMessage, PasswordField, TextField } from "./fields";
import { Turnstile } from "./turnstile";
import { useCountdown } from "./use-countdown";

type Problem = "duplicate" | "turnstile" | "unavailable" | "email";

/** Field keys double as the inputs' ids and as their labels in the copy. */
type FieldKey = "name" | "orgName" | "email" | "password";

/** Rendered on the server (src/features/account/server/copy.ts); `{…}` placeholders are filled here. */
export interface SignUpCopy extends Record<FieldKey, string> {
  orgNameDescription: string;
  showPassword: string;
  hidePassword: string;
  signUp: string;
  signingUp: string;
  verifying: string;
  nameInvalid: string;
  orgNameInvalid: string;
  emailInvalid: string;
  required: string;
  passwordLength: string;
  passwordBreached: string;
  /** `{count}` */
  passwordTooShort: string;
  /** Per count of missing characters. */
  passwordCounter: CountedCopy;
  /** Per count of invalid fields. */
  errorSummary: CountedCopy;
  /** `{seconds}` */
  rateLimited: string;
  duplicateEmail: string;
  turnstileFailed: string;
  unavailable: string;
  offlineReason: string;
}

interface SignUpFormProps {
  copy: SignUpCopy;
  /** Language of the Turnstile widget. */
  locale: string;
  siteKey: string;
  /** After sign-up: an invitation to accept, or the new organisation. */
  next: string | null;
  /** Server action that creates the new user's organisation (passed in by the page). */
  createOrganization: (input: { name: string }) => Promise<Result<{ orgId: string }>>;
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;
/** How long a submit waits for Turnstile before saying the check failed. */
const TOKEN_WAIT_MS = 15_000;

/**
 * Sign-up (US-01): account, then the caller's organisation. With an
 * invitation in `next` no organisation is created — the user joins one.
 */
export function SignUpForm({ copy, locale, siteKey, next, createOrganization }: SignUpFormProps) {
  const online = useOnline();
  const hydrated = useHydrated();
  const countdown = useCountdown();
  const joining = next === INVITATION_PATH;
  const [values, setValues] = useState({ name: "", orgName: "", email: "", password: "" });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [breached, setBreached] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [verifying, setVerifying] = useState(false);
  const [summary, setSummary] = useState<FieldKey[]>([]);
  const tokenWaiter = useRef<((token: string | null) => void) | null>(null);
  const onToken = useCallback((next: string | null) => {
    setToken(next);
    if (next !== null) {
      tokenWaiter.current?.(next);
      tokenWaiter.current = null;
    }
  }, []);
  const onTurnstileError = useCallback(() => {
    tokenWaiter.current?.(null);
    tokenWaiter.current = null;
    setProblem("turnstile");
  }, []);

  /** A submit before Turnstile has answered waits for it instead of failing. */
  function nextToken(): Promise<string | null> {
    if (token !== null) {
      return Promise.resolve(token);
    }
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        tokenWaiter.current = null;
        resolve(null);
      }, TOKEN_WAIT_MS);
      tokenWaiter.current = (value) => {
        window.clearTimeout(timer);
        resolve(value);
      };
    });
  }

  const show = (field: string) => submitted || touched[field] === true;
  const errors = {
    name: show("name") && values.name.trim() === "" ? copy.nameInvalid : undefined,
    orgName: !joining && show("orgName") && (values.orgName.trim().length < 2 || values.orgName.trim().length > 120) ? copy.orgNameInvalid : undefined,
    email:
      problem === "email"
        ? copy.emailInvalid
        : show("email") && !EMAIL.test(values.email.trim())
          ? values.email === ""
            ? copy.required
            : copy.emailInvalid
          : undefined,
    password: breached
      ? copy.passwordBreached
      : show("password") && missingPasswordCharacters(values.password) > 0
        ? fill(copy.passwordTooShort, { count: missingPasswordCharacters(values.password) })
        : undefined,
  };
  const passwordDescription =
    errors.password !== undefined
      ? undefined
      : values.password === ""
        ? copy.passwordLength
        : missingPasswordCharacters(values.password) > 0
          ? counted(copy.passwordCounter, missingPasswordCharacters(values.password))
          : undefined;
  const blocked = !online || countdown.seconds > 0;

  function update(field: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    if (field === "email" && problem === "email") {
      setProblem(null);
    }
    if (field === "password") {
      setBreached(false);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Inputs are uncontrolled, so text typed before hydration is kept; the
    // form is the source of truth at submit time.
    const form = new FormData(event.currentTarget);
    const typed = {
      name: String(form.get("name") ?? ""),
      orgName: String(form.get("organization") ?? ""),
      email: String(form.get("email") ?? ""),
      password: String(form.get("new-password") ?? ""),
    };
    setValues(typed);
    setSubmitted(true);
    const isBreached = isBreachedPassword(typed.password);
    setBreached(isBreached);
    const orgNameLength = typed.orgName.trim().length;
    // In form order: the first invalid field gets focus, and with more than
    // three a summary links to each (03 §2, §22).
    const invalid = (
      [
        typed.name.trim() === "" ? "name" : null,
        !joining && (orgNameLength < 2 || orgNameLength > 120) ? "orgName" : null,
        !EMAIL.test(typed.email.trim()) ? "email" : null,
        isBreached || missingPasswordCharacters(typed.password) > 0 ? "password" : null,
      ] as const
    ).filter((key): key is FieldKey => key !== null);
    setSummary(invalid.length > 3 ? invalid : []);
    if (invalid.length > 0) {
      const first = invalid[0];
      // After React has rendered the messages, so the field is read with its error.
      requestAnimationFrame(() => {
        if (first !== undefined) {
          document.getElementById(first)?.focus();
        }
      });
      return;
    }
    if (pending || blocked) {
      return;
    }
    setPending(true);
    setProblem(null);
    setVerifying(token === null);
    const captcha = await nextToken();
    setVerifying(false);
    if (captcha === null) {
      setPending(false);
      setProblem("turnstile");
      return;
    }
    const outcome = await postAuth(
      "/sign-up/email",
      { name: typed.name.trim(), email: toAsciiEmail(typed.email), password: typed.password },
      { "x-captcha-response": captcha },
    );
    // Tokens are single-use: whatever happened, the next attempt needs a new one.
    setToken(null);
    setResetKey((key) => key + 1);
    if (outcome.kind !== "ok") {
      setPending(false);
      if (outcome.kind === "error" && outcome.status === 422 && outcome.code !== "PASSWORD_TOO_SHORT") {
        setProblem("duplicate");
      } else if (outcome.kind === "error" && outcome.code === "PASSWORD_COMPROMISED") {
        setBreached(true);
      } else if (outcome.kind === "error" && outcome.code === "INVALID_EMAIL") {
        setProblem("email");
      } else if (outcome.kind === "error" && outcome.status === 429) {
        countdown.start(outcome.retryAfterSeconds ?? 60);
      } else if (outcome.kind === "error" && (outcome.status === 403 || outcome.code === "MISSING_RESPONSE")) {
        setProblem("turnstile");
      } else {
        setProblem("unavailable");
      }
      return;
    }
    if (joining && next !== null) {
      window.location.assign(next);
      return;
    }
    const created = await createOrganization({ name: typed.orgName });
    window.location.assign(created.ok ? `/app/${created.value.orgId}` : "/app/new?reason=org-failed");
  }

  return (
    <form method="post" noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4">
      {summary.length > 0 ? (
        <div role="alert" className="flex flex-col gap-1 rounded-md bg-danger-subtle px-3 py-2 text-sm text-fg">
          <p>{counted(copy.errorSummary, summary.length)}</p>
          <ul className="flex list-inside list-disc flex-col">
            {summary.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className={buttonClasses("link")}>
                  {copy[id]}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {countdown.seconds > 0 ? <FormMessage>{fill(copy.rateLimited, { seconds: countdown.seconds })}</FormMessage> : null}
      {problem === "duplicate" ? <FormMessage>{copy.duplicateEmail}</FormMessage> : null}
      {problem === "turnstile" ? <FormMessage>{copy.turnstileFailed}</FormMessage> : null}
      {problem === "unavailable" ? <FormMessage>{copy.unavailable}</FormMessage> : null}
      <TextField
        id="name"
        label={copy.name}
        name="name"
        autoComplete="name"
        autoFocus
        maxLength={120}
        onChange={(event) => update("name", event.target.value)}
        onBlur={() => setTouched((state) => ({ ...state, name: values.name !== "" }))}
        error={errors.name}
      />
      {joining ? null : (
        <TextField
          id="orgName"
          label={copy.orgName}
          name="organization"
          autoComplete="organization"
          maxLength={120}
          description={copy.orgNameDescription}
          onChange={(event) => update("orgName", event.target.value)}
          onBlur={() => setTouched((state) => ({ ...state, orgName: values.orgName !== "" }))}
          error={errors.orgName}
        />
      )}
      <TextField
        id="email"
        label={copy.email}
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        spellCheck={false}
        onChange={(event) => update("email", event.target.value)}
        onBlur={() => setTouched((state) => ({ ...state, email: values.email !== "" }))}
        error={errors.email}
      />
      <PasswordField
        id="password"
        label={copy.password}
        name="new-password"
        autoComplete="new-password"
        maxLength={PASSWORD_MAX_LENGTH}
        description={passwordDescription}
        onChange={(event) => update("password", event.target.value)}
        onBlur={() => {
          setTouched((state) => ({ ...state, password: values.password !== "" }));
          setBreached(isBreachedPassword(values.password));
        }}
        error={errors.password}
        showLabel={copy.showPassword}
        hideLabel={copy.hidePassword}
      />
      <Turnstile siteKey={siteKey} language={locale} onToken={onToken} onError={onTurnstileError} resetKey={resetKey} />
      <button
        type="submit"
        className={`${buttonClasses("primary", "md")} w-full md:w-auto md:self-start`}
        aria-busy={pending}
        disabled={blocked || !hydrated}
        aria-describedby={online ? undefined : "offline-reason"}
      >
        {copy.signUp}
      </button>
      {online ? null : (
        <p id="offline-reason" className="text-sm text-fg-muted">
          {copy.offlineReason}
        </p>
      )}
      <p role="status" className={verifying ? "text-sm text-fg-muted" : "sr-only"}>
        {verifying ? copy.verifying : pending ? copy.signingUp : ""}
      </p>
    </form>
  );
}
