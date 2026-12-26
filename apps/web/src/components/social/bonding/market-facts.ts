import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { useChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { readableUsd } from "#web/lib/market-format.ts";

import { coinMarketFacts, windowPressure } from "./coin-market-facts.ts";
import type { useHomeCoinMarket } from "./coin-market.tsx";
import type { MarketFact } from "./CoinPageParts.tsx";

export function livePriceCursor(price: ReturnType<typeof useChartPriceRead>) {
  return price?.price != null && !price.quiet ? price.cursor : null;
}

/**
 * The figures Home's row answers, with the stream's own where the frame carries them.
 *
 * They are lifted out of the hook rather than written inline because every one of them is a plain
 * read with no state behind it, and leaving them there pushed the hook past the complexity the
 * react-doctor gate allows.
 *
 * `stats` is already newer than the read where it is non-null (`statsAfterRead`), so preferring it
 * is never showing something older. Liquidity and the pressure split stay on the read: the frame
 * sends those in quote atoms, and converting them needs `quote_usd` and `quote_decimals` applied
 * per figure, which is its own change rather than a line in this one.
 */
export function rowFigures(coin: HomeCoin | null, stats: LiveCoinStats | null) {
  return {
    /** The pool's depth, what the day's buyers were worth, and how much the biggest holders hold. */
    recordedHigh: coin?.recorded_high,
    liquidityUsd: coin?.pool_liquidity?.usd ?? null,
    /**
     * Wallets that bought in the window, not buys: ten buys by one wallet is one buyer.
     *
     * The read answers this and the frame does not get a say, even though the frame has a `buyers`
     * field for the same window. Two reasons, and the second is why `??` cannot paper over it.
     * A graduated coin's curve stops trading, so its frame reports `0` buyers for 24h while the
     * read still counts the 37 wallets that bought on the pool -- and `0 ?? 37` is `0`, because
     * nullish coalescing falls through for null and not for zero. The page showed "Buyers 0", and
     * flickered to 37 and back on every poll, because `statsAfterRead` withholds a frame older than
     * the read and the figure swapped source each time it did.
     *
     * Treating zero as absent would hide the honest zero of a coin nobody has bought yet, so the
     * fix is not a looser fallback: the two are different counts over different venues, and the
     * read is the one that spans the coin's whole life.
     */
    buyers: coin?.activity?.buyers ?? null,
    /**
     * The ten largest wallets' share, from the trader stats rather than from `top_holders.share_bps`.
     * The latter is the share of however many holders the preview happened to return, so it moves with
     * a request parameter; `top10_bps` is ten wallets by definition, pools and the sale excluded.
     */
    topShareBps: stats?.health.top10Bps ?? coin?.trader_stats?.top10_bps ?? null,
    /** The read's Top 10 leaves out service wallets; the frame's figure follows the same rule. */
    topExcludesServices: coin?.trader_stats?.top10_excludes_services === true,
    /**
     * The curve's own share of the live supply, which only the frame answers. Every share here is
     * measured against a supply the curve is part of, so on a coin still filling, `topShareBps`
     * reads low whatever the wallets hold; this is what makes it readable, and null where the read
     * is all there is.
     */
    curveShareBps: stats?.health.curveBps ?? null,
    /** Who launched it: their share of the supply, and whether they have ever sold it. */
    dev: coin?.trader_stats?.dev ?? null,
    /** Dollars bought minus dollars sold in the window; null when a trade in it is unpriced. */
    netUsd: coin?.trader_stats?.net_usd ?? null,
    /** What the window's dollars and wallets were split between buying and selling. */
    pressure: windowPressure(coin?.activity ?? null),
  };
}

/**
 * The coin page's row of facts: how deep the pool is, what traded today, how many wallets bought,
 * how many hold, and how much of the supply the biggest holders between them hold.
 *
 * The board's five, in the board's order. FDV and supply left it: on a coin whose price is on the
 * screen already they restate it, where liquidity, buyers and the top holders' share are the three
 * things a trader cannot work out from the price. The top share is the concentration read the
 * holders list answers at length, said in one number before the list is opened.
 *
 * Every figure rides the coins read the page already makes, so the row costs no request of its own.
 */
export function marketFacts(
  market: ReturnType<typeof useHomeCoinMarket>,
  /** Undefined while Home's read is on its way, so the cell waits; null when nobody counts them. */
  holders: number | null | undefined,
  pool: Readonly<{ exists: boolean; dayVolumeUsd: string | null; untracked?: boolean }>,
  fdvUsd: string | null,
): readonly MarketFact[] {
  const fdv = fdvUsd === null ? null : readableUsd(fdvUsd);
  // Liquidity, Buyers and Top have no answer in the page's own read, so on first paint they are a
  // skeleton rather than nothing: the row is five cells wide before the figures arrive and five
  // after, and the cards under it do not move when they land. A coin still on its curve has no pool
  // at all, so Liquidity is absent there -- a blank where a number can never come is not a wait.
  //
  // Top is answered by the frame as well now, which shortens its wait on a live coin but does not
  // remove it: the first frame arrives after the first paint like the read does, and until one of
  // the two lands the cell still holds its place.
  // Untracked pools have no launch metrics to wait for. Speculative cells add a whole row on phones.
  const waiting = market.launchPending && !pool.untracked ? market.figurePending : undefined;
  const liquidity = market.liquidityUsd === null ? (pool.exists ? waiting : null) : readableUsd(market.liquidityUsd);
  // The page's own read answers the day's volume, so the cell is never a skeleton when the page can
  // fill it: Home's figure when Home has one, the page's when it does not.
  const volume = market.volume ?? (pool.exists && !market.hasVolumeSource && pool.dayVolumeUsd !== null ? readableUsd(pool.dayVolumeUsd) : undefined);
  return coinMarketFacts({ liquidity, volume, buyers: market.buyers, holders, top: market.topShareBps,
    topExcludesServices: market.topExcludesServices, fdv, waiting, holdersWaiting: market.figurePending, timing: market, fdvTiming: market.fdvTiming });
}

export type ListedMarket = Readonly<{ untracked: boolean; homeMarket: ReturnType<typeof useHomeCoinMarket>; major: boolean; venue?: string }>;

/** A listed coin's figures, for its desktop header and the row under its chart. */
export function listedFacts({ homeMarket, major, venue, untracked }: ListedMarket): readonly MarketFact[] {
  return marketFacts(homeMarket, homeMarket.holders ?? (homeMarket.launchPending && !untracked ? undefined : null), { exists: true, dayVolumeUsd: null, untracked },
    major ? null : homeMarket.fdvUsd ?? null)
    .map(fact => fact.label === "FDV" && fact.value == null ? { ...fact, value: homeMarket.fdvPending } : fact)
    // Keep the venue in its column if the pool read finishes without one of the primary figures.
    .filter(fact => (untracked && venue && (fact.label === "24h volume" || fact.label === "FDV"))
      || (fact.value != null && (!venue || fact.label !== "Buyers")));
}
