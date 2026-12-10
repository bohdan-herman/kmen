"use client";

import { Check, ChevronDown } from "lucide-react";
import { Button, Menu, MenuItem, MenuTrigger, Popover, type Selection } from "react-aria-components";

import { ITEM, POPOVER } from "@/shared/ui/menu";
import { buttonClasses, ICON } from "@/shared/ui/styles";

export interface FilterOption {
  id: string;
  label: string;
}

/**
 * One toolbar filter (03 §9.4): a menu button that names the filter and,
 * when set, how many values are chosen. `single` menus replace the value;
 * the others toggle values in and out.
 */
export function FilterMenu({
  label,
  options,
  selected,
  onChange,
  single = false,
  isDisabled = false,
}: {
  label: string;
  options: FilterOption[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  single?: boolean;
  isDisabled?: boolean;
}) {
  const chosen = options.filter((option) => selected.includes(option.id));
  const summary = chosen.length === 0 ? label : chosen.length === 1 ? `${label}: ${chosen[0]?.label ?? ""}` : `${label} (${chosen.length})`;
  const onSelectionChange = (keys: Selection) => {
    if (keys === "all") {
      onChange(options.map((option) => option.id));
      return;
    }
    onChange([...keys].map(String));
  };
  return (
    <MenuTrigger>
      <Button isDisabled={isDisabled} className={`${buttonClasses(chosen.length > 0 ? "secondary" : "ghost", "sm")} max-w-64`}>
        <span className="truncate">{summary}</span>
        <ChevronDown size={14} {...ICON} />
      </Button>
      <Popover placement="bottom start" offset={4} className={`${POPOVER} max-h-96 overflow-y-auto`}>
        <Menu
          aria-label={label}
          selectionMode={single ? "single" : "multiple"}
          disallowEmptySelection={false}
          selectedKeys={new Set(selected)}
          onSelectionChange={onSelectionChange}
          className="flex flex-col outline-none"
        >
          {options.map((option) => (
            <MenuItem key={option.id} id={option.id} textValue={option.label} className={ITEM}>
              {({ isSelected }) => (
                <>
                  <span className="flex size-4 items-center justify-center">{isSelected ? <Check size={14} {...ICON} /> : null}</span>
                  {option.label}
                </>
              )}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
