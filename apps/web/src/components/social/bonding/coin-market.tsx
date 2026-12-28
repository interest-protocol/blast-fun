"use client";

import { WaitingFigure } from "#web/components/blast-ui/blocks/coin/WaitingFigure.tsx";

import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { changeBps as changeSince } from "@blast/core/modules/social/prices/change.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { holderReadOf, newestHolders } from "./coin-checks.ts";
import { coinAtPrice } from "#web/components/social/coin-home/live-market.ts";
import { dayOpenServes, useServingClock } from "#web/components/social/prices/day-open.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { useQuery } from "@tanstack/react-query";
import { useContext, useState, type ReactNode } from "react";

import { movePeriod, shortPeriod } from "#web/lib/home-window.ts";
import { useCoinTabTitle } from "#web/modules/launchpad-coin/use-coin-tab-title.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { compactFigure } from "#web/lib/market-format.ts";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { HolderLine } from "./HolderLine.tsx";
import { useCoinOrdersLink } from "#web/components/launchpad/trade/orders/coin-orders.tsx";
import { priceCoversHeader, type ChartPriceRead, type ChartPriceUpdate, type KnownChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartMarketCapSupply, useMarketCapLeads, useMarketCapRate, type MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { CoinHeaderFactRow } from "./coin-header-facts.tsx";
import { formatChange, priceDirection } from "#web/components/presale-pages/sale-market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { legacyCoinMarketQuery } from "./bonding-client.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { usePriceDelay } from "#web/components/launchpad/coin/price-delay.ts";
import { statsAfterRead, streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { dayVolume } from "#web/components/social/coin-home/home-model.ts";
import { VolumeText } from "#web/components/social/coin-home/VolumeText.tsx";
import { coinPageQuery } from "#web/components/social/coin-home/home-client.ts";
import { frameLeadsMove, marketValuesAt, marketValuesCheckpoint, valuesPageCheckpoint } from "#web/components/social/coin-home/market-refresh.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { answeredAt, statsRetrying, traderStatsPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { useCoinOpenedAt } from "#web/components/presale-pages/coin-opened-at.tsx";
import { frameMeasuredWith } from "#web/components/social/prices/day-move.ts";
import { liveUsdPrice, TILE_OPENS_MS, useCoinReturns } from "#web/components/social/prices/use-coin-returns.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinTerminal, useNarrowCoin } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { listedFacts, type ListedMarket, rowFigures } from "./market-facts.ts";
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
  const { changeBps, dayPeriod, day, lastDay } = useHeaderMove(price.coinType, streamed, price.units, read, streamJoining);
  const live = liveUsdPrice(price.units, useCoinPriceCurrency(), price.read);
  const home = useHomeCoin(price.coinType, streamed);
  const current = homeServes(home.coin, home.readAt, useServingClock(home.coin !== null))();
  const returns = useCoinReturns({ coinType: price.units?.coinType ?? price.coinType, decimals: price.units?.memeDecimals, day, lastDay, hour: current ? hour : null, stats: streamed, live, launchedMs });
  return <CoinTerminal {...panel} price={<>
      {venue && !read && <span className={styles.emptyVenue}><DexIdentity venue={venue} size={18} /></span>}
      <MarketPrice {...price} changeBps={changeBps} dayPeriod={dayPeriod} />
    </>}
    returns={returns} />;
}

/** A coin page with a chart carries the day's volume, the holders and the high in its header. A tablet has no room there and keeps them in the row. */
export function useHeaderFactsShown(chart: unknown) {
  const narrow = useNarrowCoin();
  const phone = usePhoneLayout();
  return !!chart && (phone || !narrow);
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
  return { coin, stats, ...leadingStats(data, coin, streamed), isLoading, firstLoading: isLoading && !isFetched, failed: isError, readAt: coin ? marketValuesAt(data, coin, dataUpdatedAt) : dataUpdatedAt, pending, statsRetry, asOf: coin ? data?.as_of.timestamp_ms ?? undefined : undefined };
}

/** Which figures the stream says for a coin beside Home's, whose answer is `page`. */
function leadingStats(page: unknown, coin: HomeCoin | null, streamed: LiveCoinStats | null) {
  return {
    /** Newer than Home's price, which can be one kept from an earlier page. */
    priceStats: coin ? statsAfterRead(streamed, marketValuesCheckpoint(page, coin)) : streamed,
    /** Says the move, rather than Home (`frameLeadsMove`). */
    moveStats: !streamed || !coin || frameLeadsMove(page, coin, streamed.checkpoint) ? streamed : null,
    /** The page that Home's values came with. */
    checkpoint: coin && valuesPageCheckpoint(page, coin),
    /** Of the price in them, which can be read after that page. */
    priceCheckpoint: coin && marketValuesCheckpoint(page, coin),
  };
}

function homeFdvTiming(
  { coin, priceStats }: Pick<ReturnType<typeof useHomeCoin>, "coin" | "priceStats">,
  discovery: ReturnType<typeof useLegacyMarket> | undefined,
) {
  if (priceStats?.fdvUsd != null) return undefined;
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
  const { coin, stats, priceStats, firstLoading, pending: sourcePending, asOf } = source;
  const discovery = legacy?.discovery;
  const pending = <WaitingFigure sample="00.0K" />;
  const fdvUsd = priceStats?.fdvUsd ?? coin?.fdv_usd ?? discovery?.fdvUsd;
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

type HomeMove = Readonly<{ bps: number | null | undefined; atPrice: boolean }>;

/**
 * The move from Home's day open to a price of `asOf`: undefined once that open no longer serves (`dayOpenServes`), or
 * for a price from after a young coin's first day. Home's own move belongs to Home's price: `atPrice` says that this is not that one.
 */
function changeSinceDayOpen(coin: HomeCoin, usdPrice: string, asOf: number, serves: (priceAsOf: number) => boolean): HomeMove {
  const open = coin.live_inputs?.open_24h_usd;
  const repriced = coinAtPrice(coin, { coin_type: coin.coin_type, usd_price: usdPrice, as_of_ms: asOf });
  // The same row back: the price is older than Home's, or the coin is not priced yet.
  if (repriced === coin || open == null) return { bps: coin.change_24h_bps, atPrice: false };
  const from = coin.change_24h_from_ms;
  const measured = serves(asOf) && (from == null || asOf < from + HOME_WINDOW_MS["24h"]);
  return { bps: measured ? changeSince(repriced.price_usd, open) : undefined, atPrice: measured };
}

/** Whether Home's last answer still measures a move for this page, and for a price of `priceAsOf` (`dayOpenServes`). */
function homeServes(coin: HomeCoin | null, readAt: number, now: number | null, forMs?: number) {
  const until = coin?.live_inputs?.open_24h_until_ms ?? coin?.live_inputs?.baselines_until_ms ?? Infinity;
  return (priceAsOf?: number) => dayOpenServes({ until, priceAsOf, readAt, now, forMs });
}

/** The price in dollars, or null while its units or its rate are missing. */
function dollarPrice(units: PriceUnits | null, rate: string | null | undefined, price: string): string | null {
  const prices = units && rate ? poolPrices(units.memeDecimals, units.quoteDecimals, rate) : null;
  return prices?.usd ? prices.price(price) : null;
}

/**
 * The 24h move Home shows for this coin at a price, and whether the stream says it. The stream's move wins while it is
 * newer than Home's read and still serves (`streamedMove`). A young or quiet coin's stream has no trade a day back to
 * measure from, so Home's move stands, revalued at the live price against Home's day open. That open is good for a
 * minute and read once a minute, so waiting for the next one would leave the old move beside a new price: it serves a
 * little longer (`dayOpenServes`). Undefined while it is still being read (the slot is held); null when there is none,
 * or Home cannot be read, or no longer prices the coin, and what it last said no longer holds. `tile`: for the 1D tile, where
 * either serves as long as the tiles' own read and is compared with it (`leadingDay`). There a price from before Home's
 * leaves Home's own move, and only one the tiles measure at too makes a move newer than its answer.
 */
function useHomeDayChange(coinType: string | null, streamed: LiveCoinStats | null, units: PriceUnits | null, streamJoining: boolean, tile = false) {
  const forMs = tile ? TILE_OPENS_MS : undefined;
  const { coin, stats, moveStats, checkpoint, priceCheckpoint, isLoading, failed, readAt, asOf: homeAsOf } = useHomeCoin(coinType, streamed);
  const currency = useCoinPriceCurrency();
  const now = useServingClock(coin !== null || streamed !== null);
  const serves = homeServes(coin, readAt, now, forMs);
  const fromStream = (price: ChartPriceUpdate | null) => streamedMove(moveStats, moveStats?.changeBps, price, currency, now, forMs);
  const fromHome = (price: ChartPriceUpdate | null): HomeMove => {
    // Held while Home's read or the stream's first stats may still come; a quiet or failed stream shows no move.
    if (!coin) return { bps: isLoading || (streamJoining && !stats) ? undefined : null, atPrice: false };
    const none = { bps: failed || "retainedMarketAsOf" in coin ? null : undefined, atPrice: false };
    if (!serves()) return none;
    const asOf = price?.provenance.timestampMs;
    const usd = price && asOf != null ? dollarPrice(units, currency?.rate, price.price) : null;
    if (usd === null || asOf == null) return { bps: coin.change_24h_bps, atPrice: false };
    const change = changeSinceDayOpen(coin, usd, asOf, serves);
    return change.bps === undefined ? none : change;
  };
  return (price: KnownChartPrice | null) => {
    const ofStream = fromStream(price);
    const { bps, atPrice } = ofStream === null ? fromHome(tile && price && !priceCoversHeader(price, priceCheckpoint) ? null : price) : { bps: ofStream, atPrice: false };
    const answer = checkpoint ?? -1;
    const confirmed = liveUsdPrice(units, currency, price)?.close ?? null;
    return {
      bps,
      /** What that move covers, "24h" or less. The stream only sends full days. */
      period: shortPeriod(coin && homeAsOf !== undefined && ofStream === null ? movePeriod(coin, "24h", homeAsOf) : undefined),
      ...(ofStream !== null && moveStats ? frameMeasuredWith(moveStats, confirmed) : { answer, price: (atPrice ? confirmed?.provenance.checkpoint : null) ?? priceCheckpoint ?? answer }),
    };
  };
}

/** The header's move and what it covers. `day` is the same move for the 1D tile, which a coin recorded since today has none of, and `lastDay` serves it as long as the tiles' own read, which can be older. */
export function useHeaderMove(coinType: string | null, streamed: LiveCoinStats | null, units: PriceUnits | null, price: KnownChartPrice | null, streamJoining: boolean) {
  const header = useHomeDayChange(coinType, streamed, units, streamJoining)(price);
  const last = useHomeDayChange(coinType, streamed, units, streamJoining, true)(price);
  const fullDay = (move: typeof header) => move.period === "24h" ? move : undefined;
  return { changeBps: header.bps, dayPeriod: header.period, day: fullDay(header)?.bps, lastDay: fullDay(last) };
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

/**
 * Without a USD high: a listed coin's chart starts when we began to follow it, so its highest can be older.
 * A major (SUI) has no volume or holder count here at all, so it names neither.
 */
export function ListedHeaderFacts({ tradeId, ...listed }: ListedMarket & Readonly<{ tradeId: string | null }>) {
  if (listed.major) return null;
  const { launchPending, figurePending } = listed.homeMarket;
  return <CoinHeaderFactRow facts={listedFacts(listed)} pending={launchPending ? figurePending : undefined} coinType={null} price={null} tradeId={tradeId} />;
}
