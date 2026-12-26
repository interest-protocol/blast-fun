"use client";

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

type Said = Readonly<{ state: string; shown: ReactNode; failed: boolean }>;

/** What has just gone, as it last was, kept for the moment it takes to fade. `state` names what shows, "" for nothing. */
export function useLeaving(state: string, shown: ReactNode, failed: boolean, target: RefObject<HTMLElement | null>): Said | null {
  const [seen, setSeen] = useState<Said & Readonly<{ left: Said | null }>>({ state, shown, failed, left: null });
  // `shown` is what the form was given, so it only differs when the form was given something else.
  if (seen.state !== state || seen.failed !== failed || !Object.is(seen.shown, shown)) {
    const last = seen.state === "" ? seen.left : seen;
    setSeen({ state, shown, failed, left: state === "" ? last : null });
  }
  const { left } = seen;
  useLayoutEffect(() => {
    if (left === null) return;
    const animation = target.current?.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: T1, easing: EASE_OUT, fill: "forwards" });
    const gone = () => setSeen((now) => (now.left === left ? { ...now, left: null } : now));
    // A cancelled one rejects: something new is showing by then.
    Promise.resolve(animation?.finished).then(gone, () => {});
    return () => animation?.cancel();
  }, [left, target]);
  return left;
}

/**
 * Its content sets its height, and a new height is reached in one short move, so what stands below slides
 * instead of jumping. A change on the way starts from where the box is. A new width lands at once: that is the
 * window, not the form. Keep a `Collapse` outside it, since that already moves its own height. A layout goes on an
 * element inside it: a class on its own box would fight with that box's `display`, and the later stylesheet wins.
 */
export function SmoothHeight({ children }: Readonly<{ children: ReactNode }>) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outer = box.current;
    const inner = content.current;
    if (!outer || !inner || typeof ResizeObserver === "undefined") return;
    let last: Readonly<{ width: number; height: number }> | null = null;
    let moving: Animation | null = null;
    const stop = () => {
      moving?.cancel();
      moving = null;
      delete outer.dataset.moving;
    };
    const observer = new ResizeObserver(() => {
      const now = { width: inner.offsetWidth, height: inner.offsetHeight };
      const before = last;
      last = now;
      if (before === null || (before.height === now.height && before.width === now.width)) return;
      const from = moving ? Number.parseFloat(getComputedStyle(outer).height) : before.height;
      stop();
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
      stop();
    };
  }, []);
  return <div className={styles.box} ref={box}><div className={styles.content} ref={content}>{children}</div></div>;
}
