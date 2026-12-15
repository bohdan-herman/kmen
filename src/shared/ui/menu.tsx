"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { Header, Menu, MenuItem, type MenuItemProps, MenuSection, Popover, Separator } from "react-aria-components";

import { ICON } from "./styles";

/**
 * Menu and popover styling (03 §13): raised surface, 4 px padding, 32 px items
 * (48 px on touch), fade and scale from the trigger side. At most 320 px wide,
 * so a long header (the e-mail) truncates instead of leaving a 375 px phone.
 */
export const POPOVER =
  "min-w-56 max-w-80 rounded-lg bg-raised p-1 shadow-popover outline-none transition duration-(--k-dur-2) ease-enter " +
  "data-entering:scale-(--k-scale-enter) data-entering:opacity-0 data-exiting:opacity-0 data-exiting:duration-100 data-exiting:ease-exit";

export const ITEM =
  "flex min-h-8 cursor-default items-center gap-2 rounded-sm px-2 text-base text-fg outline-none pointer-coarse:min-h-12 " +
  "data-focused:bg-hover data-pressed:bg-pressed data-disabled:text-fg-disabled";

/** `header`: context shown above the items (e.g. the signed-in e-mail), not an item itself. */
export function MenuPopover({ label, header, children }: { label: string; header?: ReactNode; children: ReactNode }) {
  return (
    <Popover placement="bottom start" offset={4} className={POPOVER}>
      {header === undefined ? null : <div className="px-2 pt-1 pb-2 text-sm text-fg-muted">{header}</div>}
      <Menu aria-label={label} className="flex flex-col outline-none">
        {children}
      </Menu>
    </Popover>
  );
}

export function MenuEntry(props: MenuItemProps & { children: ReactNode }) {
  return <MenuItem {...props} className={ITEM} />;
}

export function MenuDivider() {
  return <Separator className="my-1 h-px bg-line" />;
}

/** A titled group of mutually exclusive choices (menuitemradio); the current one carries a check. */
export function MenuChoices<K extends string>({
  title,
  choices,
  selected,
  onSelect,
}: {
  title: string;
  choices: readonly { id: K; label: string }[];
  selected: K;
  onSelect: (id: K) => void;
}) {
  return (
    <MenuSection
      aria-label={title}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[selected]}
      onSelectionChange={(keys) => {
        const next = choices.find((choice) => keys !== "all" && keys.has(choice.id));
        if (next !== undefined && next.id !== selected) {
          onSelect(next.id);
        }
      }}
    >
      <Header className="px-2 pt-1 pb-0.5 text-xs text-fg-subtle">{title}</Header>
      {choices.map((choice) => (
        <MenuItem key={choice.id} id={choice.id} textValue={choice.label} className={ITEM}>
          {({ isSelected }) => (
            <>
              <span className="flex size-4 shrink-0 items-center justify-center">{isSelected ? <Check size={16} {...ICON} /> : null}</span>
              {choice.label}
            </>
          )}
        </MenuItem>
      ))}
    </MenuSection>
  );
}

