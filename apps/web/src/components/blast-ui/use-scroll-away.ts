"use client";

import { useEffect } from "react";

import { SHELL_PHONE_QUERY } from "./nav";

/** Ignore smaller moves, so a resting finger does not flicker the bar. */
const JITTER = 8;
/** A page with less to scroll than this keeps its bars, so they do not hide and return in one flick. */
const SHORT_PAGE = 200;
/** A scroll goes on after the finger has left. This long without a step, it has come to rest. */
const REST_MS = 200;

/** What a phone page puts away while the reader scrolls down, by its attribute on the root element. */
const PARTS = {
  /** The tab bar, on pages that read long. The page's head and its end always show it. */
  tabbar: { away: "hidden", top: 64, atEnd: true, byHand: false },
  /** Home's header, live line, Top 10 and filters. Rows that arrive or load move the page too, and those put nothing away. */
  homeTop: { away: "away", top: 0, atEnd: false, byHand: true },
} as const;

/**
 * Puts one part of a phone page away while the reader scrolls down and brings it back on any scroll up. It writes
 * `data-tabbar="hidden"` or `data-home-top="away"` on the root element, and the page's CSS moves the part. `enabled`
 * false stops it on trading pages, where the tab bar stays below Buy and Sell.
 *
 * A scroll-state container query (`scrolled: bottom`) does this with no script, but Safari has no scroll-state queries
 * yet. Delete this hook once that query is Baseline: check that the bars hide and return on an iPhone.
 */
export function useScrollAway(part: keyof typeof PARTS, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const { away, top, atEnd, byHand } = PARTS[part];
    const root = document.documentElement;
    const phone = window.matchMedia(SHELL_PHONE_QUERY);
    const listening = new AbortController();
    let last = window.scrollY;
    let frame = 0;
    let touching = false;
    let hand = !byHand;
    let resting: number | undefined;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const delta = y - last;
      const room = root.scrollHeight - window.innerHeight;
      if (!phone.matches || room < SHORT_PAGE || y <= top || (atEnd && y >= room - 2) || (hand && delta <= -JITTER)) {
        delete root.dataset[part];
        last = y;
      } else if (hand && delta >= JITTER) {
        root.dataset[part] = away;
        last = y;
      } else if (!hand) last = y;
    };
    const rest = () => {
      if (!byHand) return;
      window.clearTimeout(resting);
      resting = window.setTimeout(() => { hand = touching; }, REST_MS);
    };
    const take = () => {
      hand = true;
      rest();
    };
    const scroll = () => {
      if (hand) rest();
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    const touch = (event: TouchEvent) => {
      touching = event.touches.length > 0;
      take();
    };
    const listen = { passive: true, signal: listening.signal } as const;
    window.addEventListener("scroll", scroll, listen);
    if (byHand) {
      window.addEventListener("wheel", take, listen);
      window.addEventListener("keydown", take, listen);
      window.addEventListener("pointerdown", take, listen);
      window.addEventListener("touchstart", touch, listen);
      window.addEventListener("touchend", touch, listen);
      window.addEventListener("touchcancel", touch, listen);
    }
    return () => {
      listening.abort();
      cancelAnimationFrame(frame);
      window.clearTimeout(resting);
      delete root.dataset[part];
    };
  }, [part, enabled]);
}
