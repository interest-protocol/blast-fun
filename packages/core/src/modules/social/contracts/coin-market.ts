import type {
  HomeWire,
  homeMarketWindowSchema,
  homeCoinMarketReadModelSchema,
  homeHolderPositionSchema,
  homeHoldersReadModelSchema,
  homeChartTradeSchema,
  homeChartTradesPageSchema,
} from "./home-schemas.ts";
import type { z } from "zod";

/**
 * One coin's market, holders and chart trades for the Blast mode workspace
 * and the coin page (redesign data gaps 1, 2, 3, 7, 8 and 10). Public reads on
 * the replica through `chain_read_v1` views, like Home's, and one viewer read
 * on the primary.
 *
 * - `GET /api/social/home/market?coin=<coin type>`: the coin's price, its move
 *   and buy/sell pressure over `5m`, `1h`, `4h` and `24h`, its FDV and market
 *   cap, and its pool's reserves and liquidity (`HomeCoinMarket`).
 * - `GET /api/social/home/holders?coin=<coin type>&limit=`: the coin's largest
 *   holders (an account's wallets summed) with each one's cost basis: what it
 *   paid for what it holds, its average entry, value and P&L
 *   (`HomeHoldersPage`). `limit` 1 to `HOME_HOLDERS_MAX`, default
 *   `HOME_HOLDERS_DEFAULT`. With `exits=1` each holder also carries what it
 *   sold (`sold_atoms`, `proceeds_usd`).
 * - `GET /api/social/home/trades?coin=&from_ms=&to_ms=&min_usd=`: the coin's
 *   trades of at least `min_usd` (default and minimum
 *   `HOME_BIG_TRADE_USD`) in `(from_ms, to_ms]`, newest first, at most
 *   `HOME_CHART_TRADES_MAX`: the chart's "Big trades" overlay
 *   (`HomeChartTradesPage`).
 * - The same with `creator=1` and no `min_usd`: the trades of the wallet that
 *   made the coin, at any size from `TINY_TRADE_USD`, for the chart's "Dev
 *   buy" and "Dev sell" marks. Same shape, `min_usd` null (a server from
 *   before the parameter answers the big trades, with a `min_usd`), and its
 *   own `HOME_CHART_TRADES_MAX`: past it the newest are kept and `truncated`
 *   is true, so a reader that wants more asks again with an earlier `to_ms`.
 *   Trades of one checkpoint share a timestamp, so a cut inside one can leave
 *   some of them unreachable. Empty for a coin with no known creator. Round `from_ms` and
 *   `to_ms` up to a shared step (30 s, say) so every tab on the coin asks for,
 *   and shares, one cached answer; a `to_ms` ahead of the chain clock is cut
 *   to it.
 * - `GET /api/social/me/home/trades?coin=&from_ms=&to_ms=`: the signed-in
 *   viewer's own trades of the coin from every wallet linked to the account,
 *   same shape: the chart's "My swaps" overlay. Account required,
 *   `private, no-store`.
 *
 * The public answers are the same for every caller and a 200 is publicly
 * cached for ten seconds (`s-maxage=10`), as Home's are; the live-hints
 * stream tells a page when to read again. Every read is bounded by the
 * watermark: trades up to the market pipeline's committed checkpoint and
 * nothing after the chain clock (`clock_ms`).
 *
 * **Coverage.** Trades are `chain_read_v1.activity`'s `trade_buy` and
 * `trade_sell` rows. blast-infra reads a sale coin's trades from each
 * transaction's balance changes, never from one pool's events, so they are
 * every buy and sell of the coin on any venue and route: its migration pool,
 * any other Cetus, Bluefin or Aftermath pool, an aggregator. Each row names
 * its venue (`other` for a route across pools). The pressure and volumes are
 * therefore across venues; an arbitrage that leaves the sender's balance of
 * the coin unchanged is no trade. A standalone vault coin's trades are the
 * swaps of its registered pool only.
 *
 * **Missing figures** are null (or absent), never 0: a window with no
 * price at its start has no move, a side with no priced trade has no USD.
 */

export const SOCIAL_HOME_MARKET_ROUTE = "GET /api/social/home/market";
export const SOCIAL_HOME_MARKET_PATH = "/api/social/home/market";
export const SOCIAL_HOME_HOLDERS_ROUTE = "GET /api/social/home/holders";
export const SOCIAL_HOME_HOLDERS_PATH = "/api/social/home/holders";
export const SOCIAL_HOME_TRADES_ROUTE = "GET /api/social/home/trades";
export const SOCIAL_HOME_TRADES_PATH = "/api/social/home/trades";
export const SOCIAL_HOME_MY_TRADES_ROUTE = "GET /api/social/me/home/trades";
export const SOCIAL_HOME_MY_TRADES_PATH = "/api/social/me/home/trades";

/** The market's windows, shortest first, and their lengths. */
export const HOME_MARKET_WINDOWS = ["5m", "1h", "4h", "24h"] as const;
export type HomeMarketWindowName = (typeof HOME_MARKET_WINDOWS)[number];
export const HOME_MARKET_WINDOW_MS: Readonly<
  Record<HomeMarketWindowName, number>
> = Object.freeze({
  "5m": 300_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "24h": 86_400_000,
});

/** One window `(from_ms, to_ms]` of the coin's market. */
export type HomeMarketWindow = HomeWire<z.infer<typeof homeMarketWindowSchema>>;

export type HomeCoinMarket = HomeWire<
  z.infer<typeof homeCoinMarketReadModelSchema>
>;

/** The holders read's page sizes. */
export const HOME_HOLDERS_DEFAULT = 50;
export const HOME_HOLDERS_MAX = 100;
/** `exits=1` on the holders read. Opt-in: open tabs from before these fields parse a holder strictly and refuse the page. */
export const HOME_HOLDER_EXITS_PARAM = "exits";
/** Adds what each holder paid for its buys (`bought_usd`) and when it first bought (`first_buy_ms`). */
export const HOME_HOLDER_BUYS_PARAM = "buys";
/**
 * `why=1` on the holders read. Opt-in for the same reason `exits` is: a tab
 * from before these fields parses a holder strictly and refuses the page.
 */
/** Request volume-weighted prices of indexed purchases independently of remaining basis. */
export const HOME_HOLDER_AVERAGE_BUY_PARAM = "avg_buy";
/** Only the single public wallet holding this position, when verified. */
export const HOME_HOLDER_WALLET_PARAM = "holder_wallet";
export const HOME_HOLDER_WHY_PARAM = "why";
/** Native launches only. Full exits count. Missing coverage or hidden trades return null. */
export const HOME_COIN_INSIGHTS_PARAM = "insights";
/**
 * `all_traders=1` beside `insights=1`: rank every wallet, unnamed ones as addresses, not only accounts that share
 * their portfolio. Opt-in: a tab from before it parses each trader as an account and refuses the page.
 */
export const HOME_COIN_ALL_TRADERS_PARAM = "all_traders";
/** `creator=1` on the public trades read: the coin creator's own trades. */
export const HOME_CREATOR_TRADES_PARAM = "creator";

/**
 * One holder with its cost basis, measured against its balance by the
 * portfolio's rule (`portfolio/cost-basis.ts`, the same figures a profile
 * shows): `basis_usd` what it paid for what it holds, `pnl_usd` and
 * `pnl_multiple` at the coin's fresh price. `average_entry_usd` is the
 * basis per whole token, twelve significant digits, null whenever the basis
 * is incomplete. `value_usd` is the balance at the price now, two places.
 * A sale's coin and a coin launched on a Blast curve, filling or graduated,
 * have a basis. Every holder of any other coin (a tracked pool's) answers the
 * unknown basis: only some of its trades are indexed.
 *
 * With `why=1`: `why_entry_id`, `why_at_ms` and `why_rockets` beside the `why`
 * itself — the post the why is on, when the why was written, and how many
 * rockets that post holds. A why lives on its author's own post about the coin,
 * so the rockets are that post's, which is what a reader rockets. All three are
 * null exactly when `why` is.
 *
 * With `exits=1`: `sold_atoms` and `proceeds_usd`, every sale the holder made
 * and its dollars. Several holders' average exit price is the sum of their
 * dollars over the sum of their tokens. A holder that never sold answers `"0"`
 * and `"0.00"`. Both are null when one sale's amount or dollars is unknown,
 * while trading is hidden, and wherever the basis cannot be read at all. They do not follow
 * `basis_complete`: tokens that arrived at no known cost still sell at a known
 * price.
 */
export type HomeHolderPosition = HomeWire<
  z.infer<typeof homeHolderPositionSchema>
>;

export type HomeHoldersPage = HomeWire<
  z.infer<typeof homeHoldersReadModelSchema>
>;

/**
 * Trades under this many dollars are dust: the trades lists hide them, and
 * they never become a post or the coin page's Last-trade pill.
 */
export const SMALL_TRADE_USD = 1;
/**
 * Trades under this many dollars are tiny: no trades list shows them and no
 * buy, sell, buyer or trade count counts them, with the switch on or off.
 * Volume still sums them. Jose's ruling, 2026-11-26.
 */
export const TINY_TRADE_USD = "0.01";
/** The chart's "Big trades": trades of at least this many dollars. */
export const HOME_BIG_TRADE_USD = 1_000;
/** The most trades one chart page carries, newest first. */
export const HOME_CHART_TRADES_MAX = 200;
/** The longest span one chart page covers (the chart's longest window). */
export const HOME_CHART_TRADES_SPAN_MS = 30 * 86_400_000;

/** One trade on the chart: when, which side, how much, and who (named by the naming rule at its time). */
export type HomeChartTrade = HomeWire<z.infer<typeof homeChartTradeSchema>>;

export type HomeChartTradesPage = HomeWire<
  z.infer<typeof homeChartTradesPageSchema>
>;

/** `GET /api/social/home/market` for one coin. */
export function socialHomeMarketPath(coinType: string, returns = false): string {
  const params = new URLSearchParams({ coin: coinType });
  if (returns) params.set("returns", "1");
  return `${SOCIAL_HOME_MARKET_PATH}?${params.toString()}`;
}

/** `GET /api/social/home/holders` for one coin. */
export function socialHomeHoldersPath(
  coinType: string,
  limit: number = HOME_HOLDERS_DEFAULT,
  exits = false,
  why = false,
  insights = false,
  averageBuy = false,
  holderWallet = false,
  afterRank?: number,
  allTraders = false,
  buys = false,
): string {
  const params = new URLSearchParams({ coin: coinType });
  if (limit !== HOME_HOLDERS_DEFAULT) params.set("limit", String(limit));
  if (exits) params.set(HOME_HOLDER_EXITS_PARAM, "1");
  if (buys) params.set(HOME_HOLDER_BUYS_PARAM, "1");
  if (why) params.set(HOME_HOLDER_WHY_PARAM, "1");
  if (insights) params.set(HOME_COIN_INSIGHTS_PARAM, "1");
  if (averageBuy) params.set(HOME_HOLDER_AVERAGE_BUY_PARAM, "1");
  if (afterRank !== undefined) params.set("after_rank", String(afterRank));
  if (holderWallet) params.set(HOME_HOLDER_WALLET_PARAM, "1");
  if (allTraders) params.set(HOME_COIN_ALL_TRADERS_PARAM, "1");
  return `${SOCIAL_HOME_HOLDERS_PATH}?${params.toString()}`;
}

/** `GET /api/social/home/trades` for the `big` trades or the `creator`'s, or `GET /api/social/me/home/trades` for `mine`. */
export function socialHomeChartTradesPath(
  coinType: string,
  fromMs: number,
  toMs: number,
  whose: "big" | "creator" | "mine" = "big",
): string {
  const params = new URLSearchParams({
    coin: coinType,
    from_ms: String(fromMs),
    to_ms: String(toMs),
  });
  if (whose === "creator") params.set(HOME_CREATOR_TRADES_PARAM, "1");
  return `${whose === "mine" ? SOCIAL_HOME_MY_TRADES_PATH : SOCIAL_HOME_TRADES_PATH}?${params.toString()}`;
}
