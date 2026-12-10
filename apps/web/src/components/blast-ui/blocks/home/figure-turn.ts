"use client";

import { useSyncExternalStore } from "react";

/**
 * One clock for every row's rotating figure.
 *
 * A narrow row cannot hold all of a coin's figures, so they take turns in the last slot. That makes
 * the rotation a Pulse, the one kind of effect allowed to loop, and it holds to the Pulse rules
 * (HEAT-6, Jose 2026-12-10):
 *
 * - **One clock.** Every row turns on this module's single timer, so a column still reads down and
 *   two coins are comparable at any instant. Per-row timers would drift apart within a minute and
 *   leave the lane looking like static.
 * - **It stops when the data does.** The caller passes `paused` from the health read, so movement
 *   never outlives the feed behind it. A row that keeps flipping over frozen prices is the exact
 *   thing the standard calls fake.
 * - **Reduced motion gets none of it.** The clock never starts, and the row keeps its ranked
 *   figures, so the information is the top of the ranking rather than nothing.
 *
 * The timer runs only while something is subscribed, so a page with no lanes on it costs nothing.
 */

/** Long enough to finish reading a figure you were not already looking at; short enough to feel live. */
export const FIGURE_TURN_MS = 3_000;

let turn = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function motionQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia("(prefers-reduced-motion: reduce)");
}

function reducedMotion(): boolean {
  return motionQuery()?.matches ?? false;
}

/**
 * Someone can turn reduced motion on while the lane is open, and a clock that only read the setting
 * once would keep turning for them. The listener lives as long as the clock does, so the switch
 * takes effect at once in both directions.
 */
let watching: (() => void) | null = null;

function watchMotion(): void {
  const query = motionQuery();
  if (watching || !query) return;
  const onChange = () => { if (reducedMotion()) stop(); else if (listeners.size > 0) start(); };
  query.addEventListener("change", onChange);
  watching = () => query.removeEventListener("change", onChange);
}

function stop(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

function start(): void {
  if (timer !== null || reducedMotion()) return;
  timer = setInterval(() => {
    turn += 1;
    for (const listener of listeners) listener();
  }, FIGURE_TURN_MS);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  watchMotion();
  start();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop();
    watching?.();
    watching = null;
  };
}

/** A paused row still subscribes to nothing, so it simply holds whatever the ranking put first. */
function holdStill(): () => void {
  return () => {};
}

function current(): number {
  return turn;
}

function none(): number {
  return 0;
}

/**
 * The turn this row should show. `paused` freezes it: pass the feed's own late flag, so the figures
 * stop taking turns the moment there is nothing new behind them.
 */
export function useFigureTurn(paused: boolean): number {
  const still = paused || reducedMotion();
  return useSyncExternalStore(still ? holdStill : subscribe, still ? none : current, none);
}

/** For tests: forget the clock between cases. */
export function resetFigureTurn(): void {
  stop();
  listeners.clear();
  watching?.();
  watching = null;
  turn = 0;
}
