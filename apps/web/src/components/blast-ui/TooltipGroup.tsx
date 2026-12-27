"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

/** How long a tooltip waits for a resting pointer. */
export const TOOLTIP_DELAY_MS = 180;

/** The wait for a control that says what it does itself, and that a pointer crosses again and again: a list's quick buys. */
export const PATIENT_TOOLTIP_DELAY_MS = 800;

/**
 * The app's one tooltip group. The first tooltip waits {@link TOOLTIP_DELAY_MS}; moving to the next tooltip trigger while
 * one is open, or just after it closes, shows that one at once and without its entrance (Base UI's `data-instant`).
 * A group of its own, inside it, gives one control another `delay`, which an open tooltip beside it does not cut short.
 */
export function TooltipGroup({ delay = TOOLTIP_DELAY_MS, children }: Readonly<{ delay?: number; children: ReactNode }>) {
  return (
    <Tooltip.Provider delay={delay} closeDelay={0}>
      {children}
    </Tooltip.Provider>
  );
}
