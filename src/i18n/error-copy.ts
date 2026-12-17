/**
 * The root error pages' copy in both languages. `error.tsx` and
 * `global-error.tsx` render without an i18n provider; importing the message
 * files there would ship every string of the app to every page. Kept equal to
 * `messages.*.Error` by tests/unit/error-copy.test.ts.
 */
export const ERROR_COPY = {
  cs: {
    title: "Něco se pokazilo na naší straně.",
    body: "Zkuste stránku obnovit. Pokud to přetrvává, pošlete nám kód chyby.",
    action: "Obnovit",
    codeLabel: "Kód chyby",
  },
  en: {
    title: "Something broke on our side.",
    body: "Try reloading. If it keeps happening, send us the error code.",
    action: "Reload",
    codeLabel: "Error code",
  },
} as const;
