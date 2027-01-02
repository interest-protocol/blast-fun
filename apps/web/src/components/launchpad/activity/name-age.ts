"use client";

import { useSyncExternalStore } from "react";
import { subscribeClock } from "#web/components/social/commit/commit-clock.ts";
import { pollInterval } from "#web/lib/query/polling.ts";

/** How long an answer about a person stands: who somebody is, what they hold, what they made. */
export const SURE_MS = 360_000;
/** A name changes rarely, and one taken back must not stay: every name on screen is asked for again this often, and up to a fifth later, which leaves the answer time to arrive before the last one ends. */
export const NAME_MS = 280_000;
const FAILED_MS = 60_000;
export const askNameAgain = (query: Parameters<typeof pollInterval>[1]) => pollInterval(query.state.error ? FAILED_MS : NAME_MS, query);

/** Which of these answers, by when each came, still stand. It redraws when one ends. One whose time is not known (0) does not stand. */
export function useSure(answeredMs: readonly number[]): (answeredMs: number) => boolean {
  const ended = useSyncExternalStore(subscribeClock, () => answeredMs.reduce((last, at) => at > last && Date.now() - at >= SURE_MS ? at : last, 0), () => 0);
  return at => at > ended;
}
