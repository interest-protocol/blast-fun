import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

/**
 * How long a trade waits for the ones before it. A sent trade is answered in about 25 s at worst, so after this the one
 * before is a wallet window left open. Going ahead then is safe: Sui runs only one of two trades on the same coins.
 */
export const LONGEST_WAIT_MS = 45_000;

/**
 * Runs `trade` once every earlier trade of this wallet on the same coins is over, in the order they were pressed and in
 * every tab. A trade is built on the exact coin objects the wallet holds and uses them up, so one built before the last
 * has landed is refused by Sui. `trade` lasts until its transaction landed, failed or was given up.
 *
 * `spends`: the coins it takes from the wallet, SUI too when the wallet pays the network fee. Trades that spend
 * different coins go side by side. Null, for a trade that cannot say yet, shares nothing with any other.
 */
export function inTurn<Result>(wallet: string, spends: readonly string[] | null, trade: () => Promise<Result>): Promise<Result> {
  const line = `blast:trade:${normalizeSuiAddress(wallet)}`;
  if (spends === null) return next(line, "exclusive", trade);
  // Always in the same order, so two trades never hold what the other waits for.
  const coins = [...new Set(spends.map((coin) => normalizeStructTag(coin)))].sort();
  const onCoins = coins.reduceRight((run, coin) => () => next(`${line}:${coin}`, "exclusive", run), trade);
  return next(line, "shared", onCoins);
}

async function next<Result>(name: string, mode: LockMode, run: () => Promise<Result>): Promise<Result> {
  let begun = false;
  const begin = () => {
    begun = true;
    return run();
  };
  try {
    return await navigator.locks.request(name, { mode, signal: AbortSignal.timeout(LONGEST_WAIT_MS) }, begin);
  } catch (error) {
    if (begun) throw error;
    // Waited long enough, or this browser has no locks: the trade goes ahead, as it did before there was a line.
    return begin();
  }
}
