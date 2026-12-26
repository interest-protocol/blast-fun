"use client";

import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "./use-shell-prefs";
import { EASE_IN_OUT, EASE_OUT, T2 } from "./motion-tokens";

/** The last input was the keyboard: nothing animates, fades included. */
export function keyboardInput(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.blastInput === "keyboard";
}

/** Nothing moves: reduced motion or the keyboard. A fade may still run under reduced motion (`keyboardInput` says when it may not). */
export function instantFeedback(): boolean {
  return prefersReducedMotion() || keyboardInput();
}

/** Reveal one changed region, without remounting its inputs or replaying on refresh. */
export function useFeedbackReveal<T extends HTMLElement>(value: string, target: RefObject<T | null>, { duration = 140, offset = 0 } = {}) {
  const previous = useRef(value);
  useLayoutEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    if (document.hidden || instantFeedback() || !target.current?.animate || behindModal(target.current)) return;
    const frames = offset ? [
      { opacity: 0, transform: `translateY(${offset}px)` },
      { opacity: 1, transform: "translateY(0)" },
    ] : [{ opacity: .4 }, { opacity: 1 }];
    const animation = target.current.animate(frames, {
      duration,
      easing: EASE_OUT,
    });
    return () => animation.cancel();
  }, [value, target, duration, offset]);
}

/** Under this many pixels a height change reads as the content settling, not the box moving. */
export const HEIGHT_SETTLE_FLOOR = 8;

export type HeightSettleOptions = Readonly<{
  /** The box to measure, given the element the returned ref is on. The default is that element. */
  pick?: (node: HTMLElement) => HTMLElement | null;
  duration?: number;
  floor?: number;
}>;

/**
 * A box that is a different height for each `value` grows into the new height instead of jumping to it.
 * Put the returned ref on the element inside it that changes, and `pick` the box.
 *
 * The wallet dialog is centred, so its panels being different heights moved the whole window: choosing
 * Withdraw took it 45px up and 90px taller in one frame, while the tabs it moved were the thing under
 * the pointer. CSS cannot do this on its own — the height is `auto` at both ends, so there is no
 * computed change to transition, and `interpolate-size` only interpolates a keyword against a length.
 * So the two heights are measured either side of the commit and animated between, the way a disclosure
 * opens (`installDisclosureMotion`). The box is changing shape on screen rather than arriving or
 * leaving, so the curve accelerates and decelerates.
 *
 * The first height is taken in the ref, not in an effect: a dialog's box is portalled, and at the
 * owner's first layout effect it is not reachable yet, which silently cost the first change of every
 * freshly opened dialog its animation. A change under `floor` is left alone — a line of text appearing
 * is not the window moving, and animating it would only hold the content back. Nothing animates under
 * reduced motion or from the keyboard, where the height lands at once. `data-height-settling` is on the
 * box while it moves, for a sheet to hide the scrollbar the shrink would otherwise flash.
 */
export function useHeightSettle<T extends HTMLElement>(value: string, { pick, duration = T2, floor = HEIGHT_SETTLE_FLOOR }: HeightSettleOptions = {}) {
  const previous = useRef(value);
  const box = useRef<HTMLElement | null>(null);
  const height = useRef<number | null>(null);
  const attach = useCallback((node: T | null) => {
    const found = node === null ? null : (pick ? pick(node) : node);
    box.current = found;
    // A box with no layout yet reads 0, which is not a height to grow from: better one lost animation
    // than a window unfolding from nothing.
    const measured = found === null ? 0 : found.getBoundingClientRect().height;
    height.current = measured > 0 ? measured : null;
    if (!found || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (found.hasAttribute("data-height-settling")) return;
      const settled = found.getBoundingClientRect().height;
      if (settled > 0) height.current = settled;
    });
    observer.observe(found);
    return () => observer.disconnect();
  }, [pick]);
  useLayoutEffect(() => {
    const element = box.current;
    const was = height.current;
    const now = element === null ? null : element.getBoundingClientRect().height;
    height.current = now;
    const changed = previous.current !== value;
    previous.current = value;
    if (!changed || element === null || was === null || now === null) return;
    if (Math.abs(now - was) < floor || instantFeedback() || !element.animate) return;
    element.dataset.heightSettling = "";
    // react-doctor-disable-next-line react-doctor/no-layout-property-animation -- The centred dialog must grow without shifting a control under the pointer. Heights are measured once; keyboard and reduced motion skip this.
    const animation = element.animate([{ height: `${was}px` }, { height: `${now}px` }], { duration, easing: EASE_IN_OUT });
    const settled = () => delete element.dataset.heightSettling;
    animation.onfinish = settled;
    return () => {
      settled();
      animation.cancel();
    };
  }, [value, duration, floor]);
  return attach;
}
