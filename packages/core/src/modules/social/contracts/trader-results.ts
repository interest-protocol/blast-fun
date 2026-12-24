import { SOCIAL_HOME_TRADERS_PATH } from "./home.ts";

/** How many coins each of an account's three lists carries. `total` and `usd` count them all. */
export const TRADER_RESULT_COINS = 100;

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
 * biggest loss come first, and the held coin worth the most. 404 when the account is not listed, or its figure was
 * last complete before the lists were kept.
 */
export type HomeTraderResults = {
  pnl_usd: string;
  as_of_ms: number;
  wins: TraderResultList<TraderSoldCoin>;
  losses: TraderResultList<TraderSoldCoin>;
  holding: TraderResultList<TraderHeldCoin>;
};

export const traderResultsPath = (callsign: string) =>
  `${SOCIAL_HOME_TRADERS_PATH}?${new URLSearchParams({ results: callsign })}`;
