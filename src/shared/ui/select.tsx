"use client";

import { Check, ChevronsUpDown } from "lucide-react";
import { Button, type Key, Label, ListBox, ListBoxItem, Popover, Select, SelectValue, Text } from "react-aria-components";

import { DESCRIPTION_CLASSES, ICON, LABEL_CLASSES } from "./styles";
import { useHydrated } from "./use-hydrated";

export interface SelectOption {
  id: string;
  label: string;
}

interface SelectFieldProps {
  /** Visible label; omit in tables and pass `ariaLabel` instead. */
  label?: string;
  ariaLabel?: string;
  description?: string;
  options: SelectOption[];
  selectedKey: string;
  onSelectionChange: (key: string) => void;
  isDisabled?: boolean;
  size?: "sm" | "md";
  /** Dialogs focus their first field (03 §12). */
  autoFocus?: boolean;
}

const TRIGGER =
  // No outline classes: the global :focus-visible ring applies (03 §4 — in
  // Tailwind 4 `outline-none` would also suppress a data-focus-visible ring).
  "flex w-full min-w-0 items-center justify-between gap-2 rounded-md border border-control bg-raised px-3 text-left text-fg " +
  "hover:border-fg-subtle " +
  "data-disabled:text-fg-disabled data-disabled:hover:border-control";

/**
 * Select for ≤ 12 fixed options (03 §4): React Aria `Select` with token
 * styling. It renders only after hydration: its hidden native <select> carries
 * an inline `style` attribute that the nonce-based CSP blocks in server HTML
 * (ADR 0015); rendered on the client, styles go through CSSOM and are allowed.
 * Until then an identical, inert trigger holds the place.
 */
export function SelectField({
  label,
  ariaLabel,
  description,
  options,
  selectedKey,
  onSelectionChange,
  isDisabled = false,
  size = "md",
  autoFocus = false,
}: SelectFieldProps) {
  const hydrated = useHydrated();
  const height = size === "sm" ? "h-(--k-control-sm) text-sm" : "h-(--k-control-lg) text-md md:h-(--k-control-md) md:text-base";
  if (!hydrated) {
    return (
      <div className="flex flex-col gap-1">
        {label === undefined ? null : <span className={LABEL_CLASSES}>{label}</span>}
        <span aria-hidden className={`${TRIGGER} ${height}`}>
          <span className="truncate">{options.find((option) => option.id === selectedKey)?.label}</span>
          <ChevronsUpDown size={16} {...ICON} className="shrink-0 text-fg-subtle" />
        </span>
        {description === undefined ? null : <span className={DESCRIPTION_CLASSES}>{description}</span>}
      </div>
    );
  }
  return (
    <Select
      aria-label={ariaLabel}
      selectedKey={selectedKey}
      onSelectionChange={(key: Key | null) => {
        if (key !== null) {
          onSelectionChange(String(key));
        }
      }}
      isDisabled={isDisabled}
      autoFocus={autoFocus}
      className="flex flex-col gap-1"
    >
      {label === undefined ? null : <Label className={LABEL_CLASSES}>{label}</Label>}
      <Button className={`${TRIGGER} ${height}`}>
        <SelectValue className="truncate" />
        <ChevronsUpDown size={16} {...ICON} className="shrink-0 text-fg-subtle" />
      </Button>
      {description === undefined ? null : (
        <Text slot="description" className={DESCRIPTION_CLASSES}>
          {description}
        </Text>
      )}
      <Popover
        offset={4}
        className="min-w-(--trigger-width) rounded-lg bg-raised p-1 shadow-popover outline-none transition duration-(--k-dur-2) ease-enter data-entering:opacity-0 data-exiting:opacity-0"
      >
        <ListBox className="flex flex-col outline-none">
          {options.map((option) => (
            <ListBoxItem
              key={option.id}
              id={option.id}
              textValue={option.label}
              className="flex min-h-8 cursor-default items-center gap-2 rounded-sm px-2 text-base text-fg outline-none pointer-coarse:min-h-12 data-focused:bg-hover"
            >
              {({ isSelected }) => (
                <>
                  <span className="flex w-4 justify-center">{isSelected ? <Check size={16} {...ICON} /> : null}</span>
                  {option.label}
                </>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}
