"use client";

import type { ReactElement, ReactNode } from "react";

import { Tooltip, TooltipSurface } from "../Tooltip.tsx";
import styles from "./HoverTip.module.css";

/** A desktop tip's words: one line that says it, and an optional quieter second line. */
export type HoverTipWords = Readonly<{ say: string; hint?: string }>;

/**
 * Desktop Home's hover and focus tip, above its trigger, on the board's `.k-tip` face. The app
 * shell's tooltip group sets the delay. The trigger already speaks the same words (its label), so
 * the tip is for the eyes only.
 */
export function HoverTip({ say, hint, detail, children, open, onOpenChange, belowQuote, inPanel }: HoverTipWords & Readonly<{
  children: ReactElement;
  /** A multi-line preview beside its trigger. Leave the row and its actions uncovered. */
  detail?: ReactNode;
  /** Drive it yourself, to keep it open on a press; left out, it answers hover and focus alone. */
  open?: boolean;
  belowQuote?: boolean;
  /** Position a trigger inside a KitPopoverPanel above that panel. */
  inPanel?: boolean;
  onOpenChange?: (open: boolean, why: Readonly<{ reason: string | undefined }>) => void;
}>) {
  if (detail) return <Tooltip.Root open={open} onOpenChange={onOpenChange}>
    <Tooltip.Trigger render={children} />
    <TooltipSurface positioner={{ side: "right", align: "center", sideOffset: 8, collisionPadding: 12, className: styles.previewLayer }}
      popup={{ className: styles.preview }}>
      {detail}
    </TooltipSurface>
  </Tooltip.Root>;
  return (
    <Tooltip.Root onOpenChange={onOpenChange} open={open}>
      <Tooltip.Trigger render={children} />
      <TooltipSurface popup={{ "aria-hidden": true, className: styles.tip }}
        positioner={{ side: belowQuote ? "bottom" : "top",
          sideOffset: belowQuote ? ({ side, anchor }) => side === "top" ? anchor.height + 8 : 10 : 8, collisionPadding: 12, className: inPanel ? styles.panelTipLayer : styles.tipLayer }}>
        <span>{say}</span>
        {hint ? <span className={styles.hint}>{hint}</span> : null}
      </TooltipSurface>
    </Tooltip.Root>
  );
}
