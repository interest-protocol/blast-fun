import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

/**
 * How long a trade waits for the ones before it, in all. A sent trade is answered in about 25 s at worst, so after this
 * the one before is a wallet window left open.
 */
export const LONGEST_WAIT_MS = 45_000;
/** A wait shorter than this is not worth a word. */
const WAITS_MS = 100;

/** Why a trade that stood in line was not sent, in words for the trader. */
export class NotSent extends Error {}
export const PRICE_MOVED = "The price moved. Nothing was sent. Try again.";
const STILL_OPEN = "Another trade is still open in your wallet. Nothing was sent.";

/** A trade that has to wait, and then that its turn has come. */
export type TurnNews = "waiting" | "going";

/**
 * Runs `trade` once every earlier trade of this wallet on the same coins is over, in the order they were pressed and in
 * every tab. A trade is built on the exact coin objects the wallet holds and uses them up, so one built before the last
 * has landed is refused by Sui. `trade` lasts until its transaction landed, failed or was given up. One that waited too
 * long never runs (`NotSent`): it was pressed at a price long gone.
 *
 * `spends`: the coins it takes from the wallet, SUI too when the wallet pays the network fee. Trades that spend
 * different coins go side by side. Null, for a trade that cannot say yet, shares nothing with any other.
 *
 * `tell` hears about the wait, when there is one. From then on the trade is held to the price of its press.
 */
export async function inTurn<Result>(wallet: string, spends: readonly string[] | null, trade: () => Promise<Result>, tell?: (now: TurnNews) => void): Promise<Result> {
  const line = `blast:trade:${normalizeSuiAddress(wallet)}`;
  // Always in the same order, so two trades never hold what the other waits for.
  const coins = [...new Set(spends?.map((coin) => normalizeStructTag(coin)))].sort();
  const limit = AbortSignal.timeout(LONGEST_WAIT_MS);
  let waits = false;
  const waiting = setTimeout(() => {
    waits = true;
    tell?.("waiting");
  }, WAITS_MS);
  const go = () => {
    clearTimeout(waiting);
    if (waits) tell?.("going");
    return trade();
  };
  try {
    if (spends === null) return await next(line, "exclusive", limit, go);
    return await next(line, "shared", limit, coins.reduceRight((run, coin) => () => next(`${line}:${coin}`, "exclusive", limit, run), go));
  } finally {
    clearTimeout(waiting);
  }
}

async function next<Result>(name: string, mode: LockMode, limit: AbortSignal, run: () => Promise<Result>): Promise<Result> {
  let begun = false;
  const begin = () => {
    begun = true;
    return run();
  };
  try {
    return await navigator.locks.request(name, { mode, signal: limit }, begin);
  } catch (error) {
    if (begun) throw error;
    if (limit.aborted) throw new NotSent(STILL_OPEN);
    // This browser has no locks: the trade goes ahead, as it did before there was a line.
    return begin();
  }
}
