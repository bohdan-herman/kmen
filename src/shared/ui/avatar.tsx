/** Initials only, no colour per person (03 §23). The full name is the accessible name. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter((part) => part !== "");
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

/**
 * `labelled`: the initials are the visible label of a control (avatar-only
 * buttons), so they stay in its accessible name (WCAG 2.5.3).
 */
export function Avatar({ name, size = "md", labelled = false }: { name: string; size?: "sm" | "md" | "lg"; labelled?: boolean }) {
  const sizes = { sm: "size-5", md: "size-6", lg: "size-8" };
  return (
    <span
      aria-hidden={labelled ? undefined : true}
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-fill text-xs font-medium text-fg-muted ${sizes[size]}`}
    >
      {initials(name)}
    </span>
  );
}
