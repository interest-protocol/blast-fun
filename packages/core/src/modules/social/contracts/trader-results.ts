import { SOCIAL_HOME_TRADERS_PATH } from "./home.ts";
import type { FeedItemActor } from "./items.ts";

/** How many coins each of an account's three lists carries. `total` and `usd` count them all. */
export const TRADER_RESULT_COINS = 50;
/** How many of one coin's sales an answer carries, the newest. `total` counts them all. */
export const TRADER_COIN_SALES = 50;
/** The span of `week` and of the best trades. */
export const TRADER_WEEK_MS = 7 * 86_400_000;
/** How many best trades an answer carries, and how many of them one account can have. */
export const BEST_TRADES = 20;
export const BEST_TRADES_PER_TRADER = 3;

type TraderCoin = {
  coin_type: string;
  symbol: string;
  icon_url: string | null;
  decimals: number;
  /** What the account made or lost: on the coins sold, or so far on the bought coins it still holds. */
  pnl_usd: string;
};
/** Every sale of one coin together. */
export type TraderSoldCoin = TraderCoin & {
  /** What the coins sold had cost, what they were sold for, and how many they were (atoms). */
  cost_usd: string;
  sold_usd: string;
  amount: string;
  sales: number;
  /** The UTC day of the last sale. */
  sold_on: string | null;
};
export type TraderHeldCoin = TraderCoin & {
  balance: string;
  value_usd: string | null;
  /** The part of `balance` that was bought (atoms) and its cost. Coins somebody sent have no cost and no result. */
  bought: string;
  cost_usd: string;
  /** The UTC day the coins held now were first bought. Null when the history does not say. */
  held_since: string | null;
};
export type TraderResultList<Coin> = { usd: string; total: number; coins: Coin[] };

/**
 * `GET /api/social/home/traders?results=<callsign>`: what a listed account's live figure is the sum of, from the same
 * calculation. `wins.usd`, `losses.usd` and `holding.usd` add up to `pnl_usd` to the cent. The biggest win and the
 * biggest loss come first, and the held coin worth the most. 404 when the account is not listed, or no lists that add
 * up to its figure are kept.
 */
export type HomeTraderResults = {
  pnl_usd: string;
  as_of_ms: number;
  wins: TraderResultList<TraderSoldCoin>;
  losses: TraderResultList<TraderSoldCoin>;
  holding: TraderResultList<TraderHeldCoin>;
  /**
   * What the sales of the last seven days made or lost, by coin, the best first. Coins still held are not in it. Absent
   * for a figure from before the server kept it.
   */
  week?: TraderResultList<TraderSoldCoin>;
};

/**
 * `GET /api/social/home/traders?best=week`: the coins listed accounts made the most on by selling in the last seven
 * days, the best first. Only accounts with a public portfolio, as on the leaderboard.
 */
export type HomeBestTrades = { trades: (TraderSoldCoin & { trader: FeedItemActor })[] };
export const BEST_TRADES_PATH = `${SOCIAL_HOME_TRADERS_PATH}?best=week`;

export const traderResultsPath = (callsign: string) =>
  `${SOCIAL_HOME_TRADERS_PATH}?${new URLSearchParams({ results: callsign })}`;

/**
 * One sale of a listed account. Its amounts are the bought part's: coins somebody sent have no cost and no result. Sales
 * of the coin at the same moment are one, as its line counts them, and name one transaction.
 */
export type TraderSale = {
  /** Its place on chain, which `?sale=` of the Smart Money read takes, and its transaction. */
  position: string;
  digest: string;
  timestamp_ms: number;
  amount: string;
  cost_usd: string;
  sold_usd: string;
  pnl_usd: string;
};

/**
 * `GET /api/social/home/traders?results=<callsign>&coin=<coin type>`: the sales behind one coin of the wins or the
 * losses, the newest first, from the same calculation as its line. Empty when the account's history is longer than one
 * read takes. 404 when neither list names the coin.
 */
export type TraderCoinSales = { total: number; sales: TraderSale[] };

export const traderSalesPath = (callsign: string, coin: string) =>
  `${SOCIAL_HOME_TRADERS_PATH}?${new URLSearchParams({ results: callsign, coin })}`;
