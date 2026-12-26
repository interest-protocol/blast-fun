import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PnlReplay } from "@blast/core/modules/social/contracts/pnl.ts";
import { createReadCache, sharedLoad, SHARED_READ_TTL_MS, type SharedPublicRead } from "../read-cache.ts";
import { readPnlReplay } from "./pnl-replay.ts";
import { livePnlMarkets, replayRequest } from "./pnl-route.ts";
import { readChainHoldings, readWalletHoldings } from "./wallet-holdings.ts";

export type PublicReplayReader = (addresses: readonly string[], params: URLSearchParams) => Promise<PnlReplay>;

/** Each page's balances, the ones behind the figure on its card: an account's linked wallets, or any address. */
const HOLDINGS = { profile: readWalletHoldings, wallet: readChainHoldings };

/**
 * What a PnL card on a public page replays, for anyone who opens it. Every API process shares one read per wallets
 * and position for ten seconds.
 */
export function publicReplayReader(page: keyof typeof HOLDINGS, database: () => ReadableDatabase, shared?: SharedPublicRead, now = Date.now): PublicReplayReader {
  const cache = createReadCache<PnlReplay>(SHARED_READ_TTL_MS, 128);
  return async (addresses, params) => {
    const request = replayRequest(params);
    const live = livePnlMarkets(params);
    const wallets = addresses.toSorted();
    const key = "pnl-replay:v1:" + JSON.stringify([page, wallets, request]);
    const load = async () => {
      const replay = await readPnlReplay(database(), wallets, now(), request, live, HOLDINGS[page]);
      // An icon can be a whole image, and here it would come once per trade. The page has each coin's own.
      return { ...replay, trades: replay.trades.map(trade => ({ ...trade, icon_url: null })) };
    };
    return cache.read(key, sharedLoad(shared, key, load));
  };
}
