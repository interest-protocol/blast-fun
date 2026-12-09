"use client";

import { useLayoutEffect, type RefObject } from "react";

/**
 * What the dock gives up, cheapest first: the X and Telegram links, Sound,
 * Deposit/Withdraw/Bridge, and last of all today's change. Sound and the links now float in
 * `DesktopCorner`, so their two steps hide nothing; they stay because the board's kit.css
 * rules name them, and they go with the dock. `kit.css` holds the matching
 * `[data-fit~="…"]` rules, and `load-bearing-rules.test.ts` holds this list to them.
 */
export const DOCK_FIT_STEPS = ["links", "sound", "move", "today"] as const;

/**
 * How much spare room the dock wants before it takes a control back. Today's change is redrawn as
 * the market moves, and a figure a pixel or two wider or narrower would otherwise push the row
 * over the edge and back, making the X and Telegram links blink once a second. Twelve pixels is
 * over a digit of the row's own numerals, so only a real change in the figures moves the dock now.
 */
const KEEP = 12;

/** Fitting content still reports scrollWidth == clientWidth, so measure the used space directly. */
function spareWidth(dock: HTMLElement): number {
  const box = getComputedStyle(dock);
  const slots = Array.from(dock.children);
  const padding = parseFloat(box.paddingLeft) + parseFloat(box.paddingRight);
  const gaps = Math.max(0, slots.length - 1) * (parseFloat(box.columnGap) || 0);
  const contents = slots.reduce((sum, slot) => sum + slot.getBoundingClientRect().width, 0);
  return dock.clientWidth - padding - gaps - contents;
}

/**
 * Drops the dock's cheapest control, one at a time, until its row stops overflowing. It starts
 * from nothing dropped on every measurement, so a widened window takes the controls straight
 * back — but only when there is room to spare, which is what stops a borderline row flickering.
 * A dock that fits costs one attribute write and one layout read; only a dock that does not climbs
 * the levels.
 */
export function fitDock(dock: HTMLElement): void {
  const was = dock.dataset.fit ?? "";
  const dropped = was === "" ? 0 : was.split(" ").length;
  for (let gone = 0; gone <= DOCK_FIT_STEPS.length; gone++) {
    dock.dataset.fit = DOCK_FIT_STEPS.slice(0, gone).join(" ");
    // Sub-pixel widths round `scrollWidth` up, so one pixel over is not yet a reason to hide; a
    // level that would show more than the dock shows now has to earn it with `KEEP` to spare.
    const fits = dock.scrollWidth <= dock.clientWidth + 1;
    if (fits && (gone >= dropped || spareWidth(dock) >= KEEP)) return;
  }
}

/**
 * Keeps the dock's row inside the dock.
 *
 * The dock's width comes from the window, but the width it needs comes from the data: a trader
 * holding $225 needs 873px of row, one holding $1,284,000,000 needs 989px. The board hid controls
 * at fixed window widths instead, so every balance had a band just above 900px where the row had
 * already outgrown the dock and the X and Telegram links hung outside its glass edge — 45px out at
 * a 1024px window, 129px at 940px. No window width can be the right one, because the window never
 * knows the balance. So the dock measures itself.
 *
 * `figures` is every figure the dock draws, joined: longer text never changes the dock's own box,
 * so a resize alone would not catch it.
 */
export function useDockFit(dock: RefObject<HTMLElement | null>, hasPortfolio: boolean, figures: string): void {
  useLayoutEffect(() => {
    const el = dock.current;
    if (!el) return;
    // Observing also measures once, which covers the first paint.
    const observer = new ResizeObserver(() => fitDock(el));
    observer.observe(el);
    // The total switches to its compact label even if the outer dock is width-capped.
    const amount = el.querySelector(".pf-v");
    if (amount) observer.observe(amount);
    return () => observer.disconnect();
  }, [dock, hasPortfolio]);

  useLayoutEffect(() => {
    if (dock.current) fitDock(dock.current);
  }, [dock, figures]);
}
