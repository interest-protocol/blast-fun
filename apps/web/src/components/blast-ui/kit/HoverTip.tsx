"use client";

import type { ReactElement } from "react";

import { Tooltip, TooltipSurface } from "../Tooltip.tsx";
import styles from "./HoverTip.module.css";

/** A desktop tip's words: one line that says it, and an optional quieter second line. */
export type HoverTipWords = Readonly<{ say: string; hint?: string }>;

/** The class a non-button trigger (a badge) adds so it answers hover inside a row and shows focus. */
export const hoverTipTrigger = styles.trigger;

/**
 * Desktop Home's hover and focus tip, above its trigger, on the board's `.k-tip` face. The app
 * shell's tooltip group sets the delay. The trigger already speaks the same words (its label), so
 * the tip is for the eyes only.
 */
export function HoverTip({ say, hint, children }: HoverTipWords & Readonly<{ children: ReactElement }>) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <TooltipSurface popup={{ "aria-hidden": true, className: styles.tip }}
        positioner={{ side: "top", sideOffset: 8, collisionPadding: 12, className: styles.tipLayer }}>
        <span>{say}</span>
        {hint ? <span className={styles.hint}>{hint}</span> : null}
      </TooltipSurface>
    </Tooltip.Root>
  );
}
