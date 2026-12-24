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
 * One receipt covers one transaction, and then that transaction only: once a report has matched it, the
 * receipt answers for every later report of the same transaction (the parts of one buy are not always
 * reported alike) and for no other trade. So the worst a wrong match can do is leave one other trader's
 * trade off the tape for one coin the viewer just traded.
 */
const OWN_TRADE_MS = 60_000;

/** A receipt: the coin and side it is for, when it was shown, and the transaction it turned out to be. */
type OwnTrade = Readonly<{ coinType: string; key: string; atMs: number; tx?: string }>;

/** One toast and one claim per transaction: its fill, or how a sent trade ended, updates the toast already up. */
export const tradeToastId = (digest: string) => `trade:${digest}`;

/** By receipt id, so a trade whose receipt shows twice (pending, then confirmed) is still one trade. */
const claims = new Map<string, OwnTrade>();

const tradeKey = (coinType: string, side: string) => `${coinKey(coinType) ?? coinType}:${side}`;

/**
 * Records that the viewer traded this coin: the receipt for it is on screen. The same receipt again (the
 * pending one, then the confirmed one) is the same trade, so it never arms a second claim.
 */
export function claimOwnTrade(receiptId: string, coinType: string, side: "buy" | "sell", atMs = Date.now()) {
  const key = tradeKey(coinType, side);
  if (claims.get(receiptId)?.key === key) return;
  claims.set(receiptId, { coinType, key, atMs });
}

/** The coin the trade of this receipt was for. */
export function ownTradeCoin(receiptId: string): string | null {
  return claims.get(receiptId)?.coinType ?? null;
}

/** The trade failed on Sui: no fill of the viewer's is coming, so its receipt answers for no report. */
export function dropOwnTrade(receiptId: string) {
  claims.delete(receiptId);
}

/**
 * Whether this reported trade is one the viewer just made, going by the receipts on this tab. `tx`
 * identifies the transaction reported (`checkpoint:slot`): the receipt that matches it keeps it, so every
 * later report of that same transaction is the viewer's too, and no other trade can take that receipt.
 */
export function takeOwnTrade(coinType: string, side: string, tx: string, atMs = Date.now()): boolean {
  const key = tradeKey(coinType, side);
  let free: string | undefined;
  for (const [id, claim] of claims) {
    if (claim.atMs < atMs - OWN_TRADE_MS) claims.delete(id);
    else if (claim.key !== key) continue;
    else if (claim.tx === tx) return true;
    else if (claim.tx === undefined) free ??= id;
  }
  if (free === undefined) return false;
  claims.set(free, { ...claims.get(free)!, tx });
  return true;
}

/** A presale's live report names no wallet, so this long after the viewer's own commitment any on that sale may be theirs. */
const OWN_COMMIT_MS = 30_000;
const commitments = new Map<string, number>();

/** Sends the viewer's commitment; until it is answered, and for the moment its report takes, `mayBeOwnCommitment` says yes. */
export async function sendOwnCommitment<Result>(presaleId: string, send: () => Promise<Result>): Promise<Result> {
  commitments.set(presaleId, Number.POSITIVE_INFINITY);
  try {
    return await send();
  } finally {
    commitments.set(presaleId, Date.now() + OWN_COMMIT_MS);
  }
}

export function mayBeOwnCommitment(presaleId: string, atMs = Date.now()): boolean {
  return atMs < (commitments.get(presaleId) ?? 0);
}

/** Tests only: no claim outlives its test. */
export function forgetOwnTrades() {
  claims.clear();
  commitments.clear();
}
