"use client";

import { useLayoutEffect } from "react";

import { holdTapeName, wantTapeName } from "../buy-alerts/tape-names.ts";
import type { LiveTrade } from "./live-trades-model.ts";
import { sellsOnCurve, type HomeTickerTrade } from "./use-home-board.ts";

/** A trade's own row on the server, and who made it. */
export type NamedFill = Readonly<{ position: string; actor: string; withReturn: boolean }>;

/** The trade a line shows, as the tape asks about it. Null for one the server holds no row of, or that names no trader. */
export function namedFill(trade: Pick<HomeTickerTrade, "position" | "actor" | "side" | "venue"> | null): NamedFill | null {
  return trade?.position && trade.actor ? { position: trade.position, actor: trade.actor, withReturn: sellsOnCurve(trade) } : null;
}

/** The same for a trade from a list, once that list said who made it. */
export function lastFill({ position, account }: LiveTrade): NamedFill | null {
  return position && account ? { position, actor: account.callsign, withReturn: false } : null;
}

/**
 * Keeps the name of the one trade the page's live line draws. An answer lapses after `ANSWER_TTL_MS`, so that a trader who
 * has gone private stops being named, while the phone keeps a trade up for longer than that. So the tape asks again for as
 * long as it is drawn, which renews a name that is still true. The line that draws it calls this, and nothing else: a newer
 * trade that is not on screen would take the only place, and the one being read would lose its name.
 */
export function useShownName(fill: NamedFill | null): void {
  const { position, actor, withReturn = false } = fill ?? {};
  useLayoutEffect(() => {
    if (position === undefined || actor === undefined) return;
    wantTapeName(position, actor, undefined, withReturn);
    holdTapeName(position, actor, withReturn);
    return () => holdTapeName(null);
  }, [position, actor, withReturn]);
}
