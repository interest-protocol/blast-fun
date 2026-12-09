"use client";

import type { MouseEvent, ReactElement } from "react";

import { Tooltip, TooltipSurface } from "../Tooltip.tsx";
import styles from "./HoverTip.module.css";

/** A desktop tip's words: one line that says it, and an optional quieter second line. */
export type HoverTipWords = Readonly<{ say: string; hint?: string }>;

/** The class a non-button trigger (a badge) adds so it answers hover inside a row and shows focus. */
export const hoverTipTrigger = styles.trigger;

/** Marks the link that opens a whole row or card, so a badge with a tip can hand it its click. */
export const ROW_LINK = "data-row-link";

/**
 * A badge with a tip rises above its row's stretched link to answer hover, so its click would stop
 * there. This hands the click on to that row's link, modifier keys and all, so pressing the mark
 * opens the coin as pressing the name does. The nearest ancestor holding exactly one row link is
 * the row; one holding several is a list, and a badge outside any row (a post's author) does nothing.
 */
export function passClickToRowLink(event: MouseEvent<Element>) {
  for (let node = event.currentTarget.parentElement; node; node = node.parentElement) {
    const links = node.querySelectorAll<HTMLAnchorElement>(`a[${ROW_LINK}]`);
    if (links.length === 0) continue;
    if (links.length === 1) {
      const { altKey, button, ctrlKey, metaKey, shiftKey } = event;
      links[0]!.dispatchEvent(new window.MouseEvent("click", { altKey, bubbles: true, button, cancelable: true, ctrlKey, metaKey, shiftKey, view: window }));
    }
    return;
  }
}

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
