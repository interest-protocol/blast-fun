"use client";

import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

/**
 * The trades this tab has just made, waiting for the feed to report them back.
 *
 * The tape leaves the viewer's own trade off by its trader address, but the first report of a fill does
 * not always carry one, and the ticker shows a trade for eight seconds — less time than a correction
 * takes. A receipt is this tab's own proof that the viewer traded that coin a moment ago, so the first
 * report of a trade on the same coin and side, within the window, is taken as that trade.
 *
 * One receipt covers one report: a second trade on the same coin needs its own receipt, and the worst a
 * wrong match can do is leave one other trader's trade off the tape for one coin the viewer just traded.
 */
const OWN_TRADE_MS = 60_000;

type OwnTrade = Readonly<{ key: string; atMs: number }>;

/** By receipt id, so a trade whose receipt shows twice (pending, then confirmed) is still one trade. */
const claims = new Map<string, OwnTrade>();

const tradeKey = (coinType: string, side: string) => `${coinKey(coinType) ?? coinType}:${side}`;

/** Records that the viewer traded this coin: the receipt for it is on screen. */
export function claimOwnTrade(receiptId: string, coinType: string, side: "buy" | "sell", atMs = Date.now()) {
  claims.set(receiptId, { key: tradeKey(coinType, side), atMs });
}

/**
 * Whether this reported trade is one the viewer just made, going by the receipts on this tab. Takes the
 * claim with it, so the next trade on that coin is somebody else's until the viewer trades it again.
 */
export function takeOwnTrade(coinType: string, side: string, atMs = Date.now()): boolean {
  const key = tradeKey(coinType, side);
  for (const [id, claim] of claims) {
    if (claim.atMs < atMs - OWN_TRADE_MS) claims.delete(id);
    else if (claim.key === key) {
      claims.delete(id);
      return true;
    }
  }
  return false;
}

/** Tests only: no claim outlives its test. */
export function forgetOwnTrades() {
  claims.clear();
}
