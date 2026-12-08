import { getLocale, getTranslations } from "next-intl/server";

import { LOCALES } from "@/i18n/locale";
import { buttonClasses } from "@/shared/ui/styles";

import { setLocaleAction } from "../server/actions";

const NAMES = { cs: "CS", en: "EN" } as const;
const LANGUAGE_NAMES = { cs: "Čeština", en: "English" } as const;

/** CS · EN (04-screens §1). A plain form, so it works before any JavaScript loads. */
export async function LanguageSwitch() {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("Common")]);
  return (
    <form action={setLocaleAction} aria-label={t("languageSwitch")} className="flex items-center gap-1 text-sm">
      {LOCALES.map((code, index) => (
        <span key={code} className="flex items-center gap-1">
          {index > 0 ? (
            <span aria-hidden className="text-fg-subtle">
              ·
            </span>
          ) : null}
          <button
            type="submit"
            name="locale"
            value={code}
            lang={code}
            aria-current={code === locale ? "true" : undefined}
            className={`${buttonClasses("ghost", "sm")} min-w-8 aria-current:font-semibold aria-current:text-fg`}
          >
            {NAMES[code]}
            <span className="sr-only"> {LANGUAGE_NAMES[code]}</span>
          </button>
        </span>
      ))}
    </form>
  );
}
