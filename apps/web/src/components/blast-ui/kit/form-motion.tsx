"use client";

import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { EASE_IN_OUT, EASE_OUT, T1, T2, T3 } from "../motion-tokens.ts";
import { prefersReducedMotion } from "../use-shell-prefs.ts";
import styles from "./form-motion.module.css";

/**
 * How a form moves from one state to the next: it grows, shrinks and changes its words, and never jumps
 * (Jose, 2026-12-23). A change is an answer to the trader, not a shortcut, so it moves after a typed key too.
 * Reduced motion keeps the fades and drops every movement.
 */

/** Fades an element in when `state` changes, never when it first shows. `rise`: from this many pixels below. */
export function useStateReveal(state: string, target: RefObject<HTMLElement | null>, rise = 0) {
  const previous = useRef(state);
  useLayoutEffect(() => {
    if (previous.current === state) return;
    previous.current = state;
    const moves = rise > 0 && !prefersReducedMotion();
    const animation = target.current?.animate?.([{ opacity: 0, ...(moves && { transform: `translateY(${rise}px)` }) }, { opacity: 1, ...(moves && { transform: "none" }) }], { duration: T2, easing: EASE_OUT });
    return () => animation?.cancel();
  }, [state, target, rise]);
}

/** What has just gone, kept for the moment it takes to fade. Null where nothing can animate, so it leaves at once. */
export function useLeaving<T extends object>(shown: T | null, target: RefObject<HTMLElement | null>): T | null {
  const last = useRef<T | null>(null);
  const [left, setLeft] = useState<T | null>(null);
  const isShown = shown !== null;
  useLayoutEffect(() => { if (shown) last.current = shown; });
  useLayoutEffect(() => {
    if (!isShown) return;
    setLeft(null);
    // Runs as it goes, before the browser paints without it.
    return () => setLeft(last.current);
  }, [isShown]);
  useLayoutEffect(() => {
    if (left === null) return;
    const animation = target.current?.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: T1, easing: EASE_OUT, fill: "forwards" });
    if (!animation) return setLeft(null);
    // A cancelled one rejects: something new is showing by then.
    animation.finished?.then(() => setLeft((now) => (now === left ? null : now)), () => {});
    return () => animation.cancel();
  }, [left, target]);
  return left;
}

/**
 * Its content sets its height, and a new height is reached in one short move, so what stands below slides
 * instead of jumping. A change on the way starts from where the box is. A new width lands at once: that is the
 * window, not the form. Keep a `Collapse` outside it, since that already moves its own height.
 */
export function SmoothHeight({ className, children }: Readonly<{ className?: string; children: ReactNode }>) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outer = box.current;
    const inner = content.current;
    if (!outer || !inner || typeof ResizeObserver === "undefined") return;
    let last: Readonly<{ width: number; height: number }> | null = null;
    let moving: Animation | null = null;
    const observer = new ResizeObserver(() => {
      const now = { width: inner.offsetWidth, height: inner.offsetHeight };
      const before = last;
      last = now;
      if (before === null || before.height === now.height) return;
      const from = moving ? Number.parseFloat(getComputedStyle(outer).height) : before.height;
      moving?.cancel();
      moving = null;
      delete outer.dataset.moving;
      // A box that was hidden, or is about to be, has no width either.
      if (before.width !== now.width || prefersReducedMotion()) return;
      // react-doctor-disable-next-line react-doctor/no-layout-property-animation -- What stands below must follow the edge as it moves, which no transform does. One box, 280 ms.
      const animation = outer.animate?.([{ height: `${from}px` }, { height: `${now.height}px` }], { duration: T3, easing: EASE_IN_OUT });
      if (!animation) return;
      outer.dataset.moving = "";
      moving = animation;
      animation.onfinish = () => { moving = null; delete outer.dataset.moving; };
    });
    observer.observe(inner);
    return () => {
      observer.disconnect();
      moving?.cancel();
    };
  }, []);
  return <div className={styles.box} ref={box}><div className={clsx(styles.content, className)} ref={content}>{children}</div></div>;
}
