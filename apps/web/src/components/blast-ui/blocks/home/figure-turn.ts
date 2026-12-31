"use client";

import { modalOpen } from "#web/components/ui-libraries/modal-focus.ts";
import { useSyncExternalStore } from "react";

import { useReducedMotion } from "../../use-shell-prefs";

/**
 * One clock for every row's rotating figure.
 *
 * A narrow row cannot hold all of a coin's figures, so they take turns in the last slot. That makes
 * the rotation a Pulse, the one kind of effect allowed to loop, and it holds to the Pulse rules
 * (HEAT-6, Jose 2026-12-10):
 *
 * - **One clock.** Every row turns on this module's single timer, so the lane changes as one board
 *   rather than as a field of independent blinks. Which figure is up
 *   depends on the turn alone (`figureOnTurn`), so every row shows the same measure at the same time
 *   and the list can be compared (Jose, 2026-12-28).
 * - **It stops when the data does.** The caller passes `paused`, which the row takes from the live
 *   feed's own health. Movement must never outlive the data behind it.
 * - **Reduced motion gets none of it.** The shared `useReducedMotion` is reactive, so turning the
 *   setting on mid-session stops the clock and turning it off starts it, and the row simply keeps
 *   its volume while it is still.
 *
 * The timer runs only while something is subscribed, so a page with no rotating rows costs nothing,
 * and the count restarts from volume once the last one goes.
 */

/** Long enough to finish reading a figure you were not already looking at; short enough to feel live. */
export const FIGURE_TURN_MS = 3_000;

let turn = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function stop(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    timer = setInterval(() => {
      if (modalOpen()) return;
      turn += 1;
      for (const each of listeners) each();
    }, FIGURE_TURN_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop();
    // Nothing is rotating any more, so the next lane to open starts on volume rather than
    // wherever a lane the reader has already left happened to leave the count.
    turn = 0;
  };
}

/** A still row subscribes to nothing, so it simply holds on volume. */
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
 * The turn this row should show. `paused` freezes it: the row passes its feed's health, so the
 * figures stop taking turns the moment there is nothing new behind them. A row that has nothing to
 * rotate should pass `true` as well, so it never joins the clock or re-renders on its ticks.
 */
export function useFigureTurn(paused: boolean): number {
  const reduced = useReducedMotion();
  const still = paused || reduced;
  return useSyncExternalStore(still ? holdStill : subscribe, still ? none : current, none);
}

/** For tests: forget the clock between cases. */
export function resetFigureTurn(): void {
  stop();
  listeners.clear();
  turn = 0;
}
