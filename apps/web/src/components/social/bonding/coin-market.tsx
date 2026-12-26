"use client";

import { WaitingFigure } from "#web/components/blast-ui/blocks/coin/WaitingFigure.tsx";

import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { holderReadOf, newestHolders } from "./coin-checks.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinAtPrice } from "#web/components/social/coin-home/live-market.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { useQuery } from "@tanstack/react-query";
import { useContext, useState, type ReactNode } from "react";

import { movePeriod, shortPeriod } from "#web/lib/home-window.ts";
import { useCoinTabTitle } from "#web/modules/launchpad-coin/use-coin-tab-title.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { compactFigure, readableUsd } from "#web/lib/market-format.ts";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { HolderLine } from "./HolderLine.tsx";
import { useCoinOrdersLink } from "#web/components/launchpad/trade/orders/coin-orders.tsx";
import type { useChartPriceRead, ChartPriceRead, ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartMarketCapSupply, useMarketCapLeads, useMarketCapRate, type MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { CoinHeaderFactRow } from "./coin-header-facts.tsx";
import { formatChange, priceDirection } from "#web/components/presale-pages/sale-market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { legacyCoinMarketQuery } from "./bonding-client.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { usePriceDelay } from "#web/components/launchpad/coin/price-delay.ts";
import { statsAfterRead, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { dayVolume } from "#web/components/social/coin-home/home-model.ts";
import { VolumeText } from "#web/components/social/coin-home/VolumeText.tsx";
import { coinPageQuery } from "#web/components/social/coin-home/home-client.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { answeredAt, statsRetrying, traderStatsPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { useCoinOpenedAt } from "#web/components/presale-pages/coin-opened-at.tsx";
import { liveUsdPrice, useCoinReturns } from "#web/components/social/prices/use-coin-returns.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { CoinTerminal, useNarrowCoin } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { coinMarketFacts, windowPressure } from "./coin-market-facts.ts";
import type { MarketFact } from "./CoinPageParts.tsx";
import { CoinCapFigure, CoinPriceFigure, MarketPriceRow, useLastPrice, type CapFigure, type PriceMoveLabel } from "./CoinHeaderParts.tsx";

export function QuoteMark({ coinType, coinKey, symbol }: Readonly<{ coinType: string; coinKey: string; symbol: string }>) {
  return <><CoinMark coin={{ key: coinKey, coinType, round: true, iconUrl: null, symbol }} size={18} /><span>{symbol}</span></>;
}

export type PriceUnits = Readonly<{ coinType: string | null; symbol: string; memeDecimals: number; quoteDecimals: number; quoteSymbol: string; quoteMark: ReactNode }>;

function PriceValue({ units, price: rawPrice, tradeId }: Readonly<{ units: PriceUnits; price: string; tradeId: string | null }>) {
  const { memeDecimals, quoteDecimals, quoteMark, quoteSymbol } = units;
  const currency = useCoinPriceCurrency();
  const prices = poolPrices(memeDecimals, quoteDecimals, currency?.quoteUsd);
  if (currency?.pending) return NO_VALUE;
  return <CoinPriceFigure price={prices.price(rawPrice)} tradeId={tradeId} quoteSymbol={prices.usd ? undefined : quoteSymbol} quoteMark={quoteMark} />;
}

/** No price yet: still on its way (undefined, a skeleton), or a read that ended without one. */
const missingPrice = (pending: boolean) => pending ? undefined : NO_VALUE;

/**
 * The 24h price change, from the coin's live stats: undefined while it is still read, null when there is none.
 * `period` is what it covers: less than the day for an older coin we began to record today.
 */
function dayPriceChange(changeBps: number | null | undefined, period: string): PriceMoveLabel | null | undefined {
  if (changeBps == null) return changeBps;
  // A narrow phone drops "24h", which the 1D tile names too. No tile names a shorter time.
  return { value: <>{formatChange(changeBps)} <span data-short-period={period === "24h" ? undefined : ""}>{period}<span className="sr"> price</span></span></>, direction: priceDirection(changeBps) };
}

/**
 * The market cap leads once the page has a supply and a rate, and as a skeleton while that rate is read; the
 * price stays small under it in the chosen currency. Without either, the price leads, as on a coin with no supply.
 */
function useCapFigure(units: PriceUnits | null, price: string | null | undefined, last: string | null, tradeId: string | null, pending: boolean): Readonly<{ cap: CapFigure | null | undefined; capUsd: string | null }> {
  const capRate = useMarketCapRate();
  const leads = useMarketCapLeads();
  const supply = useContext(ChartMarketCapSupply);
  if (!leads || !units) return { cap: capRate === undefined ? undefined : null, capUsd: null };
  if (capRate == null) return { cap: { figure: price == null ? missingPrice(pending) : undefined, reserve: null }, capUsd: null };
  const caps = poolPrices(units.memeDecimals, units.quoteDecimals, capRate);
  const circulating = supply && compactFigure(supply.atoms.toString(), supply.decimals);
  return {
    cap: {
      // Rivals often lead with FDV, so the same coin can read higher there; say which supply this figure counts.
      explain: circulating ? `Price × ${circulating} coins in circulation: every coin minted, less coins burned, coins sent to 0x0 and coins the curve can never sell. FDV prices every coin minted, so it can read higher.` : undefined,
      figure: price == null ? missingPrice(pending) : <CoinCapFigure cap={caps.price(price)} tradeId={tradeId} />,
      reserve: price == null && last != null ? <CoinCapFigure cap={caps.price(last)} tradeId={null} /> : null,
    },
    capUsd: price == null ? null : caps.price(price),
  };
}

/** Open Limit and DCA orders under the position, fed the live cap. */
function CoinOrdersLink({ currency, price, ...props }: Omit<Parameters<typeof useCoinOrdersLink>[0], "quoteUsd" | "quotePerToken"> & Readonly<{
  currency: ReturnType<typeof useCoinPriceCurrency>;
  price: Parameters<ReturnType<typeof poolPrices>["price"]>[0] | null | undefined;
}>) {
  const quotePerToken = price != null && props.units ? poolPrices(props.units.memeDecimals, props.units.quoteDecimals).price(price) : null;
  return useCoinOrdersLink({ ...props, quoteUsd: currency?.rate ?? null, quotePerToken });
}

/** The headline has no price it may show yet: the read is out, is older than the viewer's own trade, or waits for its units or its rate. */
function pricePending(read: ChartPriceRead | null, units: PriceUnits | null, ratePending: boolean): boolean {
  if (!read) return true;
  return read.price !== null && (read.behindFence === true || !units || ratePending);
}

export function MarketPrice({ units, read, tradeId = null, activity, showCurrency, changeBps, dayPeriod = "24h", coinType = null, quoteType, facts, priced = true }: Readonly<{
  /** False when the page knows no pool to read a price from, so none is on its way. */
  priced?: boolean;
  units: PriceUnits | null; read: ChartPriceRead | null; tradeId?: string | null; activity?: ReactNode; showCurrency?: boolean;
  changeBps?: number | null; dayPeriod?: string; coinType?: string | null; quoteType?: string | null; facts?: ReactNode;
}>) {
  const price = read?.price;
  const last = useLastPrice(price);
  const currency = useCoinPriceCurrency();
  const delayed = usePriceDelay(units?.coinType ?? null, read);
  const pending = pricePending(read, units, currency?.pending === true);
  const waiting = pending && priced;
  const { cap, capUsd } = useCapFigure(units, price, last, tradeId, waiting);
  useCoinTabTitle(units?.symbol, capUsd);
  const asOf = read?.coveredByLive ? undefined : read?.provenance.timestampMs;
  return <MarketPriceRow coinHeader delayed={delayed} priceLabel="Current pool price" price={price != null && units && !currency?.pending ? <PriceValue units={units} price={price} tradeId={tradeId} /> : missingPrice(waiting)}
    reserve={price == null && last != null && units ? <PriceValue units={units} price={last} tradeId={null} /> : null}
    timing={{ pending, asOf, maxAgeMs: WORKLOAD_ROUTES.market.maxLagMs }}
    cap={cap} change={cap ? dayPriceChange(changeBps, dayPeriod) : null} facts={facts} holder={<>
      <HolderLine coinType={coinType} capUsd={capUsd} units={units} />
      <CoinOrdersLink coinType={coinType} poolKey={read?.price != null ? read.poolKey : null} quoteType={quoteType} capUsd={capUsd} units={units} currency={currency} price={price} behind={read?.price != null && read.behindFence} />
    </>}
    activity={activity} showCurrency={showCurrency} />;
}

/** The pool headline and the daily shortcut use the same repriced Home row. */
export function PoolTerminal({ price, venue, streamed, streamJoining, launchedMs, hour, ...panel }: Readonly<{
  venue?: string; launchedMs: number | null; hour: number | null | undefined;
  price: Parameters<typeof MarketPrice>[0] & { coinType: string | null };
  streamed: LiveCoinStats | null; streamJoining: boolean;
}> & Omit<Parameters<typeof CoinTerminal>[0], "price" | "returns">) {
  const read = price.read?.price != null ? price.read : null;
  const { changeBps, dayPeriod, day } = useHeaderMove(price.coinType, streamed, price.units, read, streamJoining);
  const live = liveUsdPrice(price.units, useCoinPriceCurrency(), price.read);
  const returns = useCoinReturns({ coinType: price.units?.coinType ?? price.coinType, decimals: price.units?.memeDecimals, day, hour, stats: streamed, live, launchedMs });
  return <CoinTerminal {...panel} price={<>
      {venue && !read && <span className={styles.emptyVenue}><DexIdentity venue={venue} size={18} /></span>}
      <MarketPrice {...price} changeBps={changeBps} dayPeriod={dayPeriod} />
    </>}
    returns={returns} />;
}

export function livePriceCursor(price: ReturnType<typeof useChartPriceRead>) {
  return price?.price != null && !price.quiet ? price.cursor : null;
}

/** A desktop coin page with a chart carries liquidity, volume, holders and ATH in its header; a phone keeps them in the row. */
export function useHeaderFactsShown(chart: ReactNode) {
  const narrow = useNarrowCoin();
  return !!chart && !narrow;
}

/**
 * Home's read of this coin (one shared entry: every figure below reads the same request), and the streamed stats
 * once they are newer than it. A coin Home does not list keeps the stream's numbers alone.
 */
export function useHomeCoin(coinType: string | null, streamed: LiveCoinStats | null) {
  // `firstLoading` ends with the first answer, a failure included, so an outage's re-reads never bring a skeleton back.
  const listening = useLiveListening();
  const openedAt = useCoinOpenedAt();
  const { data, dataUpdatedAt, errorUpdatedAt, isLoading, isFetched, isError, isPlaceholderData, isStale } = useQuery({
    // "row" and not "market": the page's facts row needs the pool's liquidity (a live metric) and the
    // Checks panel needs the trader stats -- Top 10, the dev's share and whether the dev ever sold.
    // Both ride this one request, so the row and the panel cost the page no request of their own.
    ...coinPageQuery({ coinType }),
    refetchInterval: traderStatsPoll(listening, openedAt),
  }, useAppQueryClient());
  const key = coinKey(coinType);
  const coin = data?.coins.find((item) => coinKey(item.coin_type) === key) ?? null;
  const stats = coin ? statsAfterRead(streamed, data?.as_of.checkpoint ?? null) : streamed;
  const pending = Boolean(coinType && (!data || isError || isPlaceholderData || isStale));
  const statsRetry = statsRetrying(data, answeredAt({ dataUpdatedAt, errorUpdatedAt }), openedAt);
  return { coin, stats, isLoading, firstLoading: isLoading && !isFetched, pending, statsRetry, asOf: coin ? data?.as_of.timestamp_ms ?? undefined : undefined };
}

function homeFdvTiming(
  { coin, stats }: Pick<ReturnType<typeof useHomeCoin>, "coin" | "stats">,
  discovery: ReturnType<typeof useLegacyMarket> | undefined,
) {
  if (stats?.fdvUsd != null) return undefined;
  if (coin?.fdv_usd == null) return discovery?.fdvUsd != null ? discovery.fdvTiming : undefined;
  if ("retainedMarketAsOf" in coin) {
    return { pending: true, asOf: typeof coin.retainedMarketAsOf === "number" ? coin.retainedMarketAsOf : undefined };
  }
}

type LegacyMarketInput = Readonly<{ discovery: ReturnType<typeof useLegacyMarket>; decimals: number }>;

function legacyChartSupply(
  { coin, isLoading }: Pick<ReturnType<typeof useHomeCoin>, "coin" | "isLoading">,
  legacy: LegacyMarketInput | undefined,
): MarketCapSupply | null | undefined {
  if (!legacy) return null;
  const { discovery, decimals } = legacy;
  const atoms = coin?.live_inputs?.circulating_supply ?? discovery.market?.circulatingSupplyAtoms;
  if (atoms !== undefined) return { atoms, decimals };
  return isLoading || discovery.isLoading ? undefined : null;
}

/**
 * Home's read of one coin (the 24h volume, holder count and FDV every list shows), with the streamed stats once
 * they are newer than it. A coin Home does not list keeps the stream's numbers alone.
 */
export function useHomeCoinMarket(coinType: string | null, streamed: LiveCoinStats | null, legacy?: LegacyMarketInput) {
  const source = useHomeCoin(coinType, streamed);
  const { coin, stats, firstLoading, pending: sourcePending, asOf } = source;
  const discovery = legacy?.discovery;
  const pending = <WaitingFigure sample="00.0K" />;
  const fdvUsd = stats?.fdvUsd ?? coin?.fdv_usd ?? discovery?.fdvUsd;
  const fdvPending = coinType !== null && fdvUsd == null && (firstLoading || discovery?.firstLoading) ? pending : undefined;
  const volume = dayVolume(coin, stats);
  return {
    fdvPending,
    fdvTiming: homeFdvTiming(source, discovery),
    ...rowFigures(coin, stats),
    volume: volume ? <VolumeText volume={volume} /> : firstLoading ? pending : undefined,
    /** The skeleton a figure that only this read can answer holds its place with until it lands. */
    figurePending: pending,
    hasVolumeSource: coin !== null || stats?.volumeUsd != null,
    holders: newestHolders(streamed?.holderRead, coin && holderReadOf(coin)),
    fdvUsd,
    supply: legacyChartSupply(source, legacy),
    pending: sourcePending || fdvPending !== undefined,
    asOf,
    /** The publish digest of a coin with the quantum mark. */
    postQuantum: coin?.post_quantum,
    /** The server's word on who is behind the coin; our coin list has its own (`coinMarks`). */
    verifiedTeam: coin?.verified_team,
    /** When the coin launched, where Home knows it. */
    hour: coin?.mobile_market?.change_1h_bps,
    launchedAt: useKeptLaunch(coinType, coin?.launched_ms),
    /** Home's first read of the coin is still on its way. */
    launchPending: coinType !== null && coin === null && firstLoading,
  };
}

/** The launch time a read carried, kept when a later read comes without it (its optional source failed). */
function useKeptLaunch(coinType: string | null, launchedMs: number | null | undefined): number | null {
  const [kept, setKept] = useState<Readonly<{ coinType: string | null; at: number }> | null>(null);
  if (launchedMs != null && (kept?.coinType !== coinType || kept.at !== launchedMs)) setKept({ coinType, at: launchedMs });
  return launchedMs ?? (kept?.coinType === coinType ? kept.at : null);
}

/**
 * The 24h move Home shows for this coin. The stream's move wins when it is newer than Home's read. A young or quiet
 * coin's stream has no trade a day back to measure from, so Home's move stands, revalued at the live price against
 * Home's day open as Home revalues its own row (`coinAtPrice`) while that open is current. Undefined while it is
 * still being read (the slot is held); null when there is none.
 */
function useHomeDayChange(coinType: string | null, streamed: LiveCoinStats | null, units: PriceUnits | null, price: ChartPriceUpdate | null, streamJoining: boolean): number | null | undefined {
  const { coin, stats, isLoading } = useHomeCoin(coinType, streamed);
  const rate = useCoinPriceCurrency()?.rate;
  if (stats?.changeBps != null) return stats.changeBps;
  // Held while Home's read or the stream's first stats may still come; a quiet or failed stream shows no move.
  if (!coin) return isLoading || (streamJoining && !stats) ? undefined : null;
  const asOf = price?.provenance.timestampMs;
  if (!price || !units || !rate || asOf == null) return coin.change_24h_bps;
  const prices = poolPrices(units.memeDecimals, units.quoteDecimals, rate);
  if (!prices.usd) return coin.change_24h_bps;
  const repriced = coinAtPrice(coin, { coin_type: coin.coin_type, usd_price: prices.price(price.price), as_of_ms: asOf });
  return repriced.change_24h_bps ?? coin.change_24h_bps;
}

/** The header's move and what it covers. `day` is the same move for the 1D tile, which a coin recorded since today has none of. */
export function useHeaderMove(coinType: string | null, streamed: LiveCoinStats | null, units: PriceUnits | null, price: ChartPriceUpdate | null, streamJoining: boolean) {
  const changeBps = useHomeDayChange(coinType, streamed, units, price, streamJoining);
  const dayPeriod = useDayPeriod(coinType, streamed);
  return { changeBps, dayPeriod, day: dayPeriod === "24h" ? changeBps : undefined };
}

/** What that move covers, "24h" or less. The stream only sends full days. */
function useDayPeriod(coinType: string | null, streamed: LiveCoinStats | null): string {
  const { coin, stats, asOf } = useHomeCoin(coinType, streamed);
  return shortPeriod(coin && asOf !== undefined && stats?.changeBps == null ? movePeriod(coin, "24h", asOf) : undefined);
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

/** A legacy coin's market read; it rests while the live screen's stream carries the coin's numbers. */
export function useLegacyMarket(coinType: string, enabled: boolean, listening: boolean) {
  const { data, isLoading, isFetched, isRefetchError, isStale } = useQuery({
    ...legacyCoinMarketQuery(),
    enabled,
    refetchInterval: listening ? false : (query) => pollInterval(60_000, query),
  }, useAppQueryClient());
  const market = data?.legacyMarket?.[coinType];
  const asOf = market?.fdvAsOfMs;
  const fdvTiming = { pending: isStale || asOf === undefined, asOf, maxAgeMs: PORTFOLIO_PRICE_MAX_AGE_MS };
  return { isLoading, firstLoading: isLoading && !isFetched, market, fdvTiming, fdvUsd: isRefetchError ? undefined : data?.legacyFdvUsd?.[coinType] };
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

/**
 * Without a USD high: a listed coin's chart starts when we began to follow it, so its highest can be older.
 * A major (SUI) has no volume or holder count here at all, so it names neither.
 */
export function ListedHeaderFacts({ tradeId, ...listed }: ListedMarket & Readonly<{ tradeId: string | null }>) {
  if (listed.major) return null;
  const { launchPending, figurePending } = listed.homeMarket;
  return <CoinHeaderFactRow facts={listedFacts(listed)} pending={launchPending ? figurePending : undefined} coinType={null} price={null} tradeId={tradeId} />;
}
