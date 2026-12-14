"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { LOCALE_COOKIE, LOCALES } from "@/i18n/locale";
import { getAuth, getRequestContext, requestId } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { getServerEnv } from "@/server/env";
import { fail, ok, type Result } from "@/server/errors";
import { allowAttempt, clientIp } from "@/server/security/rate-limit";
import { safeNextPath } from "@/shared/auth/next-path";
import { THEME_COOKIE, THEMES } from "@/shared/theme";
import { z } from "zod";

import { type PasswordResetPreviewDto, previewPasswordReset, resetPassword } from "./password-reset";

const localeInput = z.object({ locale: z.enum(LOCALES) });
const themeInput = z.object({ theme: z.enum(THEMES) });

/** Ends the session server-side (the row is deleted) and clears the cookie (T-AUTH-04). */
export async function signOutAction(): Promise<void> {
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/sign-in");
}

/** "Not you?" on an invitation: sign out, then sign in again and come back (04 §1). */
export async function switchAccountAction(form: FormData): Promise<void> {
  await getAuth().api.signOut({ headers: await headers() });
  const next = safeNextPath(String(form.get("next") ?? ""), "/app");
  redirect(`/sign-in?next=${encodeURIComponent(next)}`);
}

/**
 * Switches the interface language: the cookie for this device and, when
 * signed in, the profile (02 §3.3: `lang` follows the profile).
 */
export async function setLocaleAction(form: FormData): Promise<void> {
  const parsed = localeInput.safeParse({ locale: form.get("locale") });
  if (!parsed.success) {
    return;
  }
  const { locale } = parsed.data;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 365,
  });
  const user = await getRequestContext();
  if (user !== null) {
    await withUserTx(getDb(), { ...user, orgId: null }, (tx) =>
      tx.profile.update({ where: { id: user.userId }, data: { locale } }),
    );
  }
}

/** The colour theme for this device (02 §2.1): a cookie only, read by the root layout. */
export async function setThemeAction(form: FormData): Promise<void> {
  const parsed = themeInput.safeParse({ theme: form.get("theme") });
  if (!parsed.success) {
    return;
  }
  (await cookies()).set(THEME_COOKIE, parsed.data.theme, {
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 365,
  });
}

/** Reset links share the per-IP budget of sign-in and sign-up (T-AUTH-01). */
async function allowResetAttempt(): Promise<boolean> {
  return allowAttempt(getServerEnv().RL_AUTH, `auth:${clientIp(await headers())}`);
}

/**
 * The reset page reads its token from the URL fragment and asks here, in a
 * POST body, which account it is for (ADR 0017) — never in a URL a server or
 * log could see.
 */
export async function previewPasswordResetAction(token: unknown): Promise<Result<PasswordResetPreviewDto>> {
  if (!(await allowResetAttempt())) {
    return fail("RATE_LIMITED");
  }
  return ok(await previewPasswordReset(getDb(), typeof token === "string" ? token : ""));
}

export async function resetPasswordAction(input: unknown): Promise<Result<null>> {
  if (!(await allowResetAttempt())) {
    return fail("RATE_LIMITED");
  }
  return resetPassword(getDb(), input, await requestId());
}
