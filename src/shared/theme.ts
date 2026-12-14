/**
 * The colour theme the user picked (02 §2.1): *Systém* follows the operating
 * system; *Světlý* and *Tmavý* are stored in a cookie and rendered as
 * `<html data-theme>` on the server, so the first paint is already right.
 */
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = "kmen-theme";

export function themeOf(value: string | undefined): Theme {
  return THEMES.find((theme) => theme === value) ?? "system";
}
