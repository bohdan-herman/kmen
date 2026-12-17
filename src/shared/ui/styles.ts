/**
 * Class builders for the design system's controls (03-components §1, §2), so
 * native elements (auth pages, which must stay light) and React Aria
 * components (app pages) look the same. Tokens only.
 */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost" | "link";
/** `icon-sm` / `icon-md`: square icon-only buttons (03 §1), never a text size with overridden padding. */
export type ButtonSize = "sm" | "md" | "lg" | "icon-sm" | "icon-md";

const BUTTON_BASE =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap select-none " +
  // Named colour properties: `transition-colors` also animates outline-color, so
  // the focus ring would fade in from the text colour on every Tab (02 §8.2).
  "transition-[color,background-color,border-color] duration-(--k-dur-1) ease-standard motion-safe:active:scale-98 motion-safe:data-pressed:scale-98 " +
  "disabled:cursor-not-allowed data-disabled:cursor-not-allowed aria-busy:cursor-progress";

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "h-(--k-control-sm) px-2 text-sm",
  md: "h-(--k-control-md) px-3 text-base",
  lg: "h-(--k-control-lg) px-4 text-md",
  "icon-sm": "size-(--k-control-sm) px-0",
  "icon-md": "size-(--k-control-md) px-0",
};

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-on-accent hover:bg-accent-hover data-hovered:bg-accent-hover " +
    "disabled:bg-fill disabled:text-fg-disabled data-disabled:bg-fill data-disabled:text-fg-disabled",
  secondary:
    "border border-control bg-raised text-fg hover:bg-hover data-hovered:bg-hover " +
    "disabled:text-fg-disabled data-disabled:text-fg-disabled",
  ghost: "text-fg-muted hover:bg-hover hover:text-fg data-hovered:bg-hover data-hovered:text-fg disabled:text-fg-disabled",
  danger: "bg-danger-solid text-on-danger disabled:bg-fill disabled:text-fg-disabled data-disabled:bg-fill",
  "danger-ghost": "text-danger-text hover:bg-danger-subtle data-hovered:bg-danger-subtle disabled:text-fg-disabled",
  link: "text-accent-text underline-offset-2 hover:underline data-hovered:underline",
};

export function buttonClasses(variant: ButtonVariant = "secondary", size: ButtonSize = "md"): string {
  const sizing = variant === "link" ? "h-auto px-0" : BUTTON_SIZES[size];
  return `${BUTTON_BASE} ${sizing} ${BUTTON_VARIANTS[variant]}`;
}

/** Text inputs: 32 px on desktop, 44 px and 16 px text on phones so iOS does not zoom (03 §2). */
export const INPUT_CLASSES =
  "h-(--k-control-lg) w-full min-w-0 rounded-md border border-control bg-raised px-3 text-md text-fg md:h-(--k-control-md) md:text-base " +
  "placeholder:text-fg-subtle hover:border-fg-subtle disabled:text-fg-disabled " +
  "aria-invalid:border-danger-text aria-invalid:ring-1 aria-invalid:ring-inset aria-invalid:ring-danger-text " +
  "data-invalid:border-danger-text data-invalid:ring-1 data-invalid:ring-inset data-invalid:ring-danger-text";

export const LABEL_CLASSES = "text-sm font-medium text-fg";
export const DESCRIPTION_CLASSES = "text-sm text-fg-muted";
export const FIELD_ERROR_CLASSES = "flex items-start gap-1 text-sm text-danger-text";

/** Lucide icons: one stroke width at every size (02 §9). */
export const ICON = { strokeWidth: 1.5, absoluteStrokeWidth: true, "aria-hidden": true } as const;
