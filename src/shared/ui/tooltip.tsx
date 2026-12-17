"use client";

import type { ReactNode } from "react";
import { Tooltip, TooltipTrigger } from "react-aria-components";

/**
 * The label of an icon-only button (03-components §15): after 500 ms of
 * hover or at once on keyboard focus, `Esc` closes. The button still needs
 * its own `aria-label`; the tooltip is for sighted users.
 */
export function IconTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TooltipTrigger delay={500}>
      {children}
      {/* max-w-70 = 280 px, the maximum width of a tooltip (03 §15). */}
      <Tooltip offset={6} className="max-w-70 rounded-md bg-fg px-2 py-1 text-xs text-canvas">
        {label}
      </Tooltip>
    </TooltipTrigger>
  );
}
