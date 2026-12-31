"use client";

import { ChartLineIcon, PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import type { AsOf } from "@blast/core/web/contracts/items.ts";
import { useQuery } from "@tanstack/react-query";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { Pager } from "#web/components/blast-ui/Pager.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { shortChange } from "#web/components/blast-ui/blocks/coin/price-change.ts";
import { WaitingFigure } from "#web/components/blast-ui/blocks/coin/WaitingFigure.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { coinMarketQuery } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { coinPageQuery } from "#web/components/social/coin-home/home-client.ts";
import { dayOpenServes, OPENS_SERVE_MS, useServingClock } from "#web/components/social/prices/day-open.ts";
import { useCurrentDexDay } from "#web/components/social/coin-home/use-current-dex-day.ts";
import { readAsOf } from "#web/components/social/prices/read-as-of.ts";
import { frameMeasuredWith, type DayMove } from "#web/components/social/prices/day-move.ts";
import { liveUsdPrice, TILE_OPENS_MS, useCoinReturns } from "#web/components/social/prices/use-coin-returns.ts";
import { shortTicker } from "#web/components/social/coins/coin-display.ts";
import { actorName, amountShort, dayVolume, volumeIsPartial, volumeLabel, volumeText } from "#web/components/social/coin-home/home-model.ts";
import { VolumeText } from "#web/components/social/coin-home/VolumeText.tsx";
import { Avatar } from "#web/components/social/post/PostMedia.tsx";
import { readableUsd, subscriptZeros } from "#web/lib/market-format.ts";
import { readOnReturn } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { isMigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { HomeCoinMarket } from "@blast/core/web/contracts/coin-market.ts";
import {
  HOME_MAX_HOLDERS,
  type HomeAmount,
  type HomeCoin,
  type HomeHolder,
} from "@blast/core/web/contracts/home.ts";
import type {
  SocialPresaleDetail,
  SocialPresaleShare,
} from "@blast/core/web/contracts/presales.ts";

import type { PriceWindow } from "@blast/core/web/contracts/prices.ts";

import { SalePriceChart, type MarketExtras } from "./SalePriceChart";
import { liveDayMove, presaleHolderShare, priceDirection, type PriceMove } from "./sale-market-format";
import { CompactChartLoading } from "#web/components/launchpad/chart/ChartView.tsx";
import { saleOpeningControls, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { OpeningPoolChart } from "#web/components/social/coins/OpeningPoolChart.tsx";
import { PoolChart } from "#web/components/social/coins/PoolChart.tsx";
import { PresaleHolderSummary } from "./PresaleHolderSummary";
import { ServiceTag } from "#web/components/blast-ui/blocks/coin/ServiceTag.tsx";
import { HolderLine } from "#web/components/social/bonding/HolderLine.tsx";
import { CoinTerminal } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { CoinFlow } from "#web/components/blast-ui/blocks/coin/CoinFlow.tsx";
import type { CoinHeaderMeta } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { useCoinFlow } from "#web/components/social/bonding/coin-flow.ts";
import { CoinPositionSlot, useHasOrdersPlace } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { useCoinOrdersLink } from "#web/components/launchpad/trade/orders/coin-orders.tsx";
import { coinMarketFacts } from "#web/components/social/bonding/coin-market-facts.ts";
import { ChartCard, MarketOverview, type MarketFact } from "#web/components/social/bonding/CoinPageParts.tsx";
import { CoinCapFigure, CoinPriceFigure, MarketPriceRow, PriceChange, useLastPrice, type CapFigure, type PriceMoveLabel } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { CoinHeaderFactRow } from "#web/components/social/bonding/coin-header-facts.tsx";
import { priceCoversHeader, priceInView, useChartPriceRead, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartMarketCapSupply, useMarketCapLeads, useMarketCapRate } from "#web/components/launchpad/chart/chart-market-cap.ts";
import coinStyles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { ChartLastTrade } from "#web/components/launchpad/chart/ChartLastTrade.tsx";
import { ChartTradeContext } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { CoinSounds } from "#web/components/launchpad/chart/CoinSounds.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ChartCoin, CoinPageRanges } from "#web/components/charts/kline/chart-coin.ts";
import { CoinPriceCurrencyProvider, useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { chartedPoolKey } from "#web/components/launchpad/coin/coin-chart-options.ts";
import { useLiveListening, useLiveScreen, useReportListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { usePriceDelay } from "#web/components/launchpad/coin/price-delay.ts";
import { statsAfterRead, streamedMove, useLiveCoin, type LiveCoinStats, type QuoteRate } from "#web/components/launchpad/coin/live-coin.ts";
import { holderReadOf, newestHolders } from "#web/components/social/bonding/coin-checks.ts";
import { cx, presaleSlots } from "./cx";
import { answeredAt, marketPoll, statsRetrying, traderStatsPoll } from "./sale-market-poll";
import { useCoinOpenedAt } from "./coin-opened-at.tsx";
import { presaleDelayRead, usePresalePoolRead } from "./presale-pool-read.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { atomsText, NO_VALUE } from "@blast/core/web/format.ts";
import { atLeastPow10, exactAtoms, shortFloorExact } from "@blast/core/web/exact-amount.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";

const PAGE_SIZE = 10;

function TokenAmount({
  atoms,
  decimals,
  symbol,
  label,
  assetType,
}: Readonly<{
  atoms: string;
  decimals: number | null;
  symbol: string;
  label: string;
  assetType?: string;
}>) {
  const scale = decimals ?? (assetType ? createQuoteOf(assetType)?.decimals : null);
  if (scale == null) return <>{NO_VALUE}</>;
  const value = BigInt(atoms);
  const exact = `${atomsText(value, scale)} ${symbol}`;
  const short = `${formatAmountShort(value, scale)} ${symbol}`;
  return (
    <CopyValue value={exact} label={label}>
      {short}
    </CopyValue>
  );
}

function HolderIdentity({ holder }: Readonly<{ holder: HomeHolder }>) {
  const actor = holder.actor;
  if (actor.type === "address") {
    return (
      <CopyValue value={actor.address} label="holder wallet address">
        {actor.short}
      </CopyValue>
    );
  }
  return (
    <Link className={cx(presaleSlots.saleHolderAccount)} href={actor.path}>
      <Avatar callsign={actor.callsign} src={actor.avatar_url} size={30} />
      <span>
        <b>{actorName(actor)}</b>
        <span>@{actor.callsign}</span>
      </span>
    </Link>
  );
}

export function HolderTable({ coin }: Readonly<{ coin: HomeCoin }>) {
  const [page, setPage] = useState(1);
  const holders = coin.top_holders.holders.slice(0, HOME_MAX_HOLDERS);
  const pages = Math.max(1, Math.ceil(holders.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  if (page > pages) setPage(pages);
  const start = (current - 1) * PAGE_SIZE;
  const rows = holders.slice(start, start + PAGE_SIZE);
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<PeopleIcon />}
        title={
          coin.holders === 0
            ? "No holder wallets yet"
            : "Holder balances are not available yet"
        }
      />
    );
  }
  return (
    <>
      <p className={cx("trading-chart-caption")}>
        Linked wallets grouped · excludes pool and presale balances.
      </p>
      <table
        className={cx("sale-holders-table")}
        aria-label="Top 100 holders by token balance"
      >
        <thead>
          <tr className={cx("sale-holder-head")}>
            <th scope="col">Holder</th>
            <th scope="col">Balance</th>
            <th scope="col">% of total supply</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((holder, index) => (
            <tr
              className={cx("sale-holder-row")}
              key={
                holder.actor.type === "account"
                  ? holder.actor.callsign
                  : holder.actor.address
              }
            >
              <td className={cx("sale-holder-identity")}>
                <span className={cx("sale-holder-rank", "num")}>
                  {start + index + 1}
                </span>
                <HolderIdentity holder={holder} />
                <ServiceTag service={holder.service} />
              </td>
              <td className={cx("sale-holder-balance", "num")}>
                <span
                  className={cx("sale-holder-mobile-label")}
                  aria-hidden="true"
                >
                  Balance
                </span>
                <TokenAmount
                  atoms={holder.balance}
                  assetType={coin.coin_type}
                  decimals={coin.decimals}
                  symbol={coin.symbol}
                  label={`token balance for ${actorName(holder.actor)}`}
                />
              </td>
              <td className={cx("sale-holder-share", "num")}>
                <span
                  className={cx("sale-holder-mobile-label")}
                  aria-hidden="true"
                >
                  % of total supply
                </span>
                {presaleHolderShare(holder)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className={cx("sale-holder-pagination")}>
        <p role="status">
          {start + 1}–{Math.min(start + PAGE_SIZE, holders.length)} of{" "}
          {holders.length} top holders
        </p>
        <Pager onPage={setPage} page={current} pages={pages} what="holders" />
      </div>
    </>
  );
}

/**
 * The day's volume by Home's rule (`dayVolume`), a priced subtotal saying so: the stream's `volume_24h` once it sends one, else the read's
 * curve trades plus DEX swaps. A read without that sum falls back to the pool's own volume.
 */
function volumeFigure(coin: HomeCoin | null, live: LiveCoinStats | null, volume: readonly HomeAmount[] | null, loading: boolean): ReactNode {
  const shared = dayVolume(coin, live);
  if (shared !== null) return <VolumeText volume={shared} />;
  if (!coin) return loading ? <WaitingFigure sample="0000" /> : null;
  if (!volume) return null;
  const sides = { bought: volume, sold: [], committed: [] };
  const dollars = volumeText(sides);
  if (dollars !== null) {
    const partial = volumeIsPartial(sides);
    return <VolumeText volume={{ text: dollars, label: volumeLabel("24h", dollars, undefined, partial), partial }} />;
  }
  // The server's zero row covers the pool's own trades, never its DEX swaps: it does not prove a day without trades.
  const named = volume.filter((amount) => amount.quote_symbol !== null && amount.quote_decimals !== null && amount.atoms !== "0");
  return named.length ? named.map((amount) => (
    <i className={cx("sale-volume-amount")} key={amount.quote_type}>{amountShort(amount)}</i>
  )) : null;
}

function poolBalance(atoms: string, decimals: number, symbol: string | null, label: string) {
  const units = BigInt(atoms);
  const amount = exactAtoms(units, decimals)!;
  const figure = atLeastPow10(amount, 3)
    ? shortFloorExact(amount)
    : subscriptZeros(formatAmountShort(units, decimals));
  const ticker = shortTicker(symbol);
  const exact = atomsText(units, decimals);
  return {
    short: ticker ? `${figure} ${ticker}` : `${label}: ${figure}`,
    exact: symbol?.trim() ? `${exact} ${symbol}` : `${label}: ${exact}`,
  };
}

function PoolLiquidity({ usd, market, symbol }: Readonly<{ usd: string; market: HomeCoinMarket; symbol: string | null }>) {
  const value = readableUsd(usd);
  const pool = market.pool;
  const balances = pool ? [
    poolBalance(pool.coin_atoms, market.decimals, symbol, "Token"),
    poolBalance(pool.quote_atoms, market.quote.decimals, market.quote.symbol, "Quote"),
  ] : [];
  return <dl className={cx("kv")}><div>
    <dt>Liquidity</dt>
    <dd><CopyValue
      value={value}
      label="liquidity"
      triggerLabel={`Copy liquidity: ${value}`}
      description={balances.map((balance) => balance.short).join(", ") || undefined}
      copyValue={[`$${usd}`, ...balances.map((balance) => balance.exact)].join("\n")}
    >{value}</CopyValue></dd>
  </div></dl>;
}

/** The day's move for the price line: the market read's 24-hour window, when it has both its dollar change and its percentage. */
function dayMove(market: HomeCoinMarket | null): PriceMove | null {
  const day = market?.windows["24h"];
  return day?.change_usd != null && day.change_bps != null ? { bps: day.change_bps } : null;
}

/**
 * A notice only when the market read is behind: routine freshness is not narrated. While the
 * live screen hears the coin, the read's age says nothing: it rests on purpose.
 */
function delayNote(coin: HomeCoin | null, failed: boolean, asOf: AsOf | null, nowMs: number, listening: boolean): ReactNode {
  if (!coin || !asOf) return null;
  const stale = failed || (!listening && (asOf.lag_ms > 60_000 || nowMs - asOf.timestamp_ms > 60_000));
  if (!stale) return null;
  return (
    <p className={cx("trading-chart-caption")}>
      Updates delayed · <DateStamp at={asOf.timestamp_ms} label="market update time" />
    </p>
  );
}

function overviewTiming(coinAsOf: AsOf | null, marketAsOf: AsOf | undefined, now: number, listening: boolean, pending: boolean) {
  const stamps = [coinAsOf, marketAsOf].filter((stamp) => stamp != null);
  const delayed = !listening && stamps.some((stamp) => stamp.lag_ms > 60_000 || now - stamp.timestamp_ms > 60_000);
  return {
    pending: pending || delayed,
    asOf: stamps.length ? Math.min(...stamps.map((stamp) => stamp.timestamp_ms)) : undefined,
  };
}

/** The newest known holder count, as the Checks card grades it. */
function saleHolders(coin: HomeCoin | null, latest: LiveCoinStats | null): number | null | undefined {
  return newestHolders(latest?.holderRead, coin && holderReadOf(coin)) ?? coin?.holders;
}

function poolMarketFacts({ coin, market, live, holders, volume, loading, marketLoading }: Readonly<{
  coin: HomeCoin | null; market: HomeCoinMarket | null; live: LiveCoinStats | null; holders: number | null | undefined; volume: ReactNode;
  /** The first read of the coin, and of its pool, is still out. */
  loading: boolean; marketLoading: boolean;
}>): readonly MarketFact[] {
  const depth = market?.liquidity_usd ?? coin?.pool_liquidity?.usd;
  const fdv = live?.fdvUsd ?? market?.fdv_usd;
  const wait = (reading: boolean) => reading ? <WaitingFigure sample="00.0K" /> : undefined;
  return coinMarketFacts({
    waiting: wait(loading), liquidity: depth == null ? wait(loading || marketLoading) : readableUsd(depth),
    volume, buyers: coin?.activity?.buyers, holders,
    top: live?.health?.top10Bps ?? coin?.trader_stats?.top10_bps,
    topExcludesServices: coin?.trader_stats?.top10_excludes_services === true,
    fdv: fdv == null ? wait(marketLoading) : readableUsd(fdv),
  });
}

/** The pool's facts under the chart. When the header shows the day's volume and the holders, as on a coin page, this row hides them there. */
function PoolOverview({ claim, facts, inHeader, timing, tradeId }: Readonly<{
  claim: ReactNode; facts: readonly MarketFact[]; inHeader: boolean; timing: ReturnType<typeof overviewTiming>; tradeId: string | null;
}>) {
  const phone = usePhoneLayout();
  return <>
    <MarketOverview timing={timing} tradeId={tradeId} facts={facts} inHeader={inHeader} />
    {claim}
    {phone && <CoinPositionSlot />}
  </>;
}

/** The moves and trades by window of a coin that graduated from a sale. Others can open pools for it that Blast does not follow. */
function SaleFlow(known: Readonly<{ stats: LiveCoinStats | null; quote: string; activity: HomeCoin["activity"] | undefined; waiting: boolean }>) {
  return <CoinFlow tracked model={useCoinFlow(known)} />;
}

/** No pool to read: every move is known to be missing, so nothing in the block waits. */
const NO_RETURNS: CoinReturns = { "1h": null, "6h": null, "24h": null };

/** `claim`: what the sale owes the viewer, under the facts where no trade column stands beside the chart. */
type CoinHeader = Readonly<{ coin: Parameters<typeof CoinTerminal>[0]["coin"]; identity: ReactNode; meta: CoinHeaderMeta; recentCoins?: ReactNode; claim?: ReactNode }>;
/** `facts` are the pool's market facts, so the header can show the coin page's volume, liquidity, holders and high. `flow` draws the block above Buy and Sell. */
type TerminalContent = CoinHeader & Readonly<{
  overview: ReactNode; activity: ReactNode; flow: ReactNode;
  facts: readonly MarketFact[]; tradeId: string | null; recordedHigh?: HomeCoin["recorded_high"];
}>;

function fdvFigure(fdv: string | null | undefined, loading: boolean) {
  if (fdv == null) return loading ? <WaitingFigure sample="0000" /> : null;
  return <CopyValue value={`$${fdv}`} label="FDV in USD">{readableUsd(fdv)}</CopyValue>;
}

/** The sale's FDV, holders, day's volume and venue under the chart, before a coin page header exists. */
function SaleOverview({ coin, holders, market, marketLoading, live, loading, volume, venue, timing, tradeId }: Readonly<{
  coin: HomeCoin | null; holders: number | null | undefined; market: HomeCoinMarket | null; marketLoading: boolean; live: LiveCoinStats | null; loading: boolean;
  volume: readonly HomeAmount[] | null; venue: string | null | undefined; timing: ReturnType<typeof overviewTiming>; tradeId: string | null;
}>) {
  const fdv = live?.fdvUsd ?? market?.fdv_usd;
  return <MarketOverview
    fdv={fdv}
    timing={timing}
    fdvFigure={fdvFigure(fdv, marketLoading)}
    holders={holders}
    holdersFigure={loading ? <WaitingFigure sample="0000" /> : null}
    volumeFigure={volumeFigure(coin, live, volume, loading)}
    venue={venue ?? market?.pool?.venue}
    tradeId={tradeId}
  />;
}

export function SaleMarketView({
  coin,
  market = null,
  marketLoading = false,
  marketFailed = false,
  venue,
  liquidity,
  loading,
  failed,
  asOf,
  volume,
  nowMs,
  onRetry,
  chart,
  header,
  activity,
  live = null,
  latest = live,
  joining = false,
  listening = false,
  children,
}: Readonly<{
  /** The Coin board's Activity card, handed the holders' content for its Holders tab; without it the holders keep a card of their own. */
  activity?: (holders: ReactNode) => ReactNode;
  coin: HomeCoin | null;
  /** The coin market read (`GET /api/social/home/market`): the FDV and liquidity tiles and the price's dollar move. */
  market?: HomeCoinMarket | null;
  marketLoading?: boolean;
  marketFailed?: boolean;
  venue?: string | null;
  liquidity: (SocialPresaleShare & Pick<HomeCoin, "symbol" | "decimals"> & Partial<Pick<HomeCoin, "coin_type">>) | null;
  loading: boolean;
  failed: boolean;
  asOf: AsOf | null;
  volume: readonly HomeAmount[] | null;
  nowMs: number;
  onRetry: () => void;
  header?: CoinHeader;
  chart?: (extras: MarketExtras, content?: TerminalContent) => ReactNode;
  /** The coin's stats from the tab's market stream, newer than the reads: they replace FDV, holders and the day's volume. */
  live?: LiveCoinStats | null;
  /** The coin's newest frame whatever its age: its holder count has its own date. */
  latest?: LiveCoinStats | null;
  /** The stream's first answer is still on its way. */
  joining?: boolean;
  /** The live screen hears the coin (`useLiveListening`), so the reads rest and their age is no delay. */
  listening?: boolean;
  children?: ReactNode;
}>) {
  const tradeId = market?.price_as_of_ms == null ? null : String(market.price_as_of_ms);
  const timing = overviewTiming(coin && asOf, market?.as_of, nowMs, listening, [loading, failed, marketLoading, marketFailed].some(Boolean));
  const holderCount = saleHolders(coin, latest);
  const poolFacts = poolMarketFacts({ coin, market, live, holders: holderCount, volume: volumeFigure(coin, live, volume, loading), loading, marketLoading });
  // As on a coin page, where there is a terminal header.
  const inHeader = Boolean(header && chart);
  const overview = header ? <PoolOverview claim={header.claim} facts={poolFacts} inHeader={inHeader} timing={timing} tradeId={tradeId} />
    : <SaleOverview coin={coin} holders={holderCount} market={market} marketLoading={marketLoading} live={live} loading={loading} volume={volume} venue={venue} timing={timing} tradeId={tradeId} />;
  const poolLiquidity = market?.liquidity_usd == null ? null
    : <PoolLiquidity usd={market.liquidity_usd} market={market} symbol={coin?.symbol ?? null} />;
  const note = delayNote(coin, failed, asOf, nowMs, listening);
  const holders = <SaleHolders coin={coin} liquidity={liquidity} loading={loading} failed={failed} summary={!!activity} onRetry={onRetry} />;
  if (header && chart) return chart({ note, move: dayMove(market), stats: latest }, { ...header, overview, activity: activity?.(holders), facts: poolFacts,
    flow: <SaleFlow stats={latest} activity={coin?.activity} waiting={joining || loading} quote={(coin ?? market)?.quote.symbol ?? "quote coin"} />, recordedHigh: coin?.recorded_high, tradeId });
  return (
    <>
      {chart ? chart({ note, move: dayMove(market), stats: latest }) : note}
      {overview}
      {activity?.(holders)}
      {children}
      {!activity && (
        <section className={cx("card sale-sec")} aria-label="Token holders">
          <div className={cx("sec-title")}>
            <h2>Top holders</h2>
          </div>
          {holders}
        </section>
      )}
      {poolLiquidity}
    </>
  );
}

function SaleHolders({ coin, liquidity, loading, failed, summary, onRetry }: Readonly<{
  coin: HomeCoin | null;
  liquidity: Parameters<typeof SaleMarketView>[0]["liquidity"];
  loading: boolean;
  failed: boolean;
  summary: boolean;
  onRetry: () => void;
}>) {
  const retry = <KitButton onClick={onRetry} size="xs" variant="text">Retry market data</KitButton>;
  const table = coin ? <HolderTable key={coin.coin_type} coin={coin} /> : null;
  return <>
    {coin ? (
      <>
        {summary && coin.top_holders.holders.length ? <PresaleHolderSummary coin={coin}>{table}</PresaleHolderSummary> : table}
        {failed ? retry : null}
      </>
    ) : loading ? (
      <div className={cx("sale-holders-table")} aria-busy="true" aria-label="Loading holders" role="status">
        <SkeletonText>Holder balances</SkeletonText>
      </div>
    ) : (
      <EmptyState action={retry} role="alert" title="Holder data is unavailable">Try again in a moment.</EmptyState>
    )}
    {liquidity ? (
      <dl className={cx("sale-liquidity-allocation")}>
        <div>
          <dt>Pool allocation at launch</dt>
          <dd className={cx("num")}>
            <strong>{bpsPercent(BigInt(liquidity.bps))} of supply</strong>
            <TokenAmount
              atoms={liquidity.amount}
              assetType={liquidity.coin_type}
              decimals={liquidity.decimals}
              symbol={liquidity.symbol}
              label="liquidity allocation at launch"
            />
          </dd>
        </div>
      </dl>
    ) : null}
  </>;
}

/**
 * A graduated sale's market reads: Home's row for the coin, its pool market, and the pool's live frame.
 * The coin page's chart and the Checks card read the same entries, so the card costs no request: the
 * second caller shares each query and the tab's one socket.
 *
 * "row" and not "market": the row details carry `trader_stats` (Top 10 and the dev), which the
 * Checks card needs; they are the market details plus the row's figures, so the chart loses nothing.
 */
export function useSaleMarketReads(sale: Pick<SocialPresaleDetail["presale"], "presale_id" | "sale_token">) {
  const client = useAppQueryClient();
  const listening = useLiveListening();
  const refetchInterval = marketPoll(listening);
  const openedAt = useCoinOpenedAt();
  // The row re-reads at the fast pace while it lacks trader stats, as the bonding page's does.
  const query = useQuery({ ...coinPageQuery({ coinType: sale.sale_token, presaleId: sale.presale_id }), refetchInterval: traderStatsPoll(listening, openedAt) }, client);
  // The coin's FDV and its day's move in dollars (interest-protocol/blast-v2#534), on Home's public root.
  const marketQuery = useQuery(
    // On return with the row: the header measures the live price from this read's day open.
    { ...coinMarketQuery(sale.sale_token), refetchInterval, refetchOnWindowFocus: readOnReturn },
    client,
  );
  const market = marketQuery.data?.coin_type === sale.sale_token ? marketQuery.data : null;
  const poolKey = chartedPoolKey(market?.pool);
  // The chart's own pool, so the tab's stream does not widen; a pool the stream cannot key is never joined.
  const streamed = poolKey !== null;
  const live = useLiveCoin({ coin: sale.sale_token, pools: streamed ? [poolKey] : [], expected: null, enabled: useLiveScreen() && streamed });
  const answered =
    query.data?.coins.find(
      (item) =>
        item.presale_id === sale.presale_id &&
        item.coin_type === sale.sale_token &&
        item.lifecycle === "migrated",
    ) ?? null;
  const coin = useCurrentDexDay(answered);
  const statsRetry = statsRetrying(query.data, answeredAt(query), openedAt);
  return { query, marketQuery, marketReading: firstRead(marketQuery), market, live, coin, statsRetry, stats: statsAfterRead(live.stats, query.data?.as_of.checkpoint ?? null) };
}

/** The first answer is still out. A retry after a failure is not: its figures stay a dash. */
const firstRead = (read: Readonly<{ isPending: boolean; isFetched: boolean }>) => read.isPending && !read.isFetched;

export function SaleMarket({
  sale,
  terms,
  nowMs,
  windows,
  activity,
  header,
  children,
}: Readonly<{
  sale: SocialPresaleDetail["presale"];
  terms: SocialPresaleDetail["terms"];
  nowMs: number;
  /** The range switch's windows, as the page names them. */
  windows?: readonly (readonly [PriceWindow, string])[];
  activity?: (holders: ReactNode) => ReactNode;
  header?: CoinHeader;
  children?: ReactNode;
}>) {
  const listening = useLiveListening();
  // Size the first read to this launch once. Live clock ticks must not reset a chosen window.
  const [opening] = useState(() => saleOpeningControls(sale.launched_ms ?? sale.end_ms, nowMs));
  const { query, marketQuery, marketReading, market, live, coin, stats } = useSaleMarketReads(sale);
  useReportListening(live.live);
  return (
    <SaleMarketView
      header={header}
      coin={coin}
      market={market}
      marketLoading={marketReading}
      marketFailed={marketQuery.isError || (marketQuery.isPending && marketQuery.isFetched)}
      venue={sale.venue}
      liquidity={
        terms
          ? {
              ...terms.supply.liquidity,
              coin_type: sale.sale_token,
              symbol: sale.symbol,
              decimals: sale.sale_decimals ?? null,
            }
          : null
      }
      loading={firstRead(query)}
      failed={query.isError || (query.isPending && query.isFetched)}
      asOf={query.data?.as_of ?? null}
      volume={
        coin ? (query.data?.pool_volumes?.[coin.coin_type] ?? null) : null
      }
      nowMs={nowMs}
      onRetry={() => void query.refetch()}
      activity={activity}
      live={stats}
      latest={live.stats}
      joining={live.joining}
      listening={listening}
      chart={(extras, content) => {
        if (market?.pool) return <PooledSaleChart key={`${market.pool.venue}:${market.pool.id}`} sale={sale} market={market} readAt={marketQuery.dataUpdatedAt}
          pool={market.pool} opening={opening} extras={extras} content={content} />;
        const pending = marketReading && isMigratorVenue(sale.venue);
        // The pressed frame and the answered page lead with the market cap: its place is held between them, so the chart stays put.
        const price = <MarketPriceRow coinHeader={!!content} price={pending ? undefined : NO_VALUE} cap={pending && content ? { figure: undefined } : null} reserveCurrency={content ? undefined : sale.quote_symbol} activity={pending ? null : LAST_TRADE} timing={{ pending }}
          facts={content && <SaleHeaderFacts content={content} market={null} price={null} charted={false} />} />;
        // The frame's candles stay until the market answers, and the live chart takes their place. They are a picture there too.
        const loading = <CompactChartLoading controls={opening} />;
        const chart = pending ? content ? <OpeningPoolChart coinType={sale.sale_token} presaleId={sale.presale_id} waiting={loading} /> : loading
          : <SalePriceChart embedded={!!content} sale={sale} trade={null} enabled={!marketReading} windows={windows} note={extras.note} />;
        const returns = pending ? {} : NO_RETURNS;
        if (content) return <ChartMarketCapSupply value={pending ? undefined : null}>
          <CoinTerminal {...content} price={price} foot={null} chart={chart} returns={returns} />
        </ChartMarketCapSupply>;
        return pending ? <div className={coinStyles.market} data-sale-market=""><ChartCard head={price}>{chart}</ChartCard></div> : chart;
      }}
    >
      {children}
    </SaleMarketView>
  );
}

/** The last trade in words, for a header with no chart under it to carry the flag. */
const LAST_TRADE = <ChartLastTrade placement="headline" showAge />;

/**
 * Puts the feed's last trade on the chart of `pool`, as on every coin page. The feed does not say which of the
 * coin's pools a trade was in, so its flag points at no candle.
 */
function LastTradeOnChart({ pool, children }: Readonly<{ pool: string; children: ReactNode }>) {
  const source = useContext(ChartTradeContext);
  const onChart = useMemo(() => source && { ...source, chartPool: pool, placement: "candle" as const }, [source, pool]);
  return <ChartTradeContext value={onChart}>{children}</ChartTradeContext>;
}

function PooledSaleChart({ sale, market, readAt, pool, extras, content, opening }: Readonly<{
  opening: ChartControls;
  content?: TerminalContent;
  sale: SocialPresaleDetail["presale"];
  market: HomeCoinMarket;
  /** When this page got `market`. */
  readAt: number;
  pool: NonNullable<HomeCoinMarket["pool"]>;
  extras: MarketExtras;
}>) {
  const poolKey = chartedPoolKey(pool);
  // The headline and chart hold to the same price read. Other venues have no tracked price history.
  const read = usePresalePoolRead(pool);
  const uncharted = <EmptyState icon={<ChartLineIcon />} title="No price history for this pool yet">The chart starts with the first recorded swap.</EmptyState>;
  const frame = (chart: ReactNode) => {
    const chartedPool = chart === uncharted ? null : poolKey;
    return <SaleChartCard content={content} market={market} readAt={readAt} launchedMs={sale.launched_ms} symbol={sale.symbol.replace(/^\$/, "")} move={extras.move} stats={extras.stats} activity={chartedPool ? null : LAST_TRADE} showCurrency={!chartedPool}>
      {chartedPool ? <LastTradeOnChart pool={chartedPool}>{chart}</LastTradeOnChart> : chart}
    </SaleChartCard>;
  };
  return <ChartCoin value={content ? market.coin_type : null}><CoinPriceCurrencyProvider quoteType={market.quote.type} quoteSymbol={market.quote.symbol}>
    <ChartMarketCapSupply value={market.supply && { atoms: market.supply.circulating, decimals: market.decimals }}>
      {poolKey !== null ? <PoolChart
        poolKey={poolKey}
        coinType={sale.sale_token}
        symbol={sale.symbol}
        decimals={market.decimals}
        quote={{ coinType: market.quote.type, symbol: market.quote.symbol, decimals: market.quote.decimals }}
        initialControls={opening}
        live
        price={read?.price != null ? read : null}
        uncovered={uncharted}
        frame={frame}
      /> : frame(<EmptyState icon={<ChartLineIcon />} title="Price history isn’t tracked for this pool" />)}
    </ChartMarketCapSupply>
    {extras.note}
    <CoinSounds coinType={sale.sale_token} poolKey={poolKey} quoteDecimals={market.quote.decimals} />
  </CoinPriceCurrencyProvider></ChartCoin>;
}

/**
 * The day window's own move in the live message, at the price on screen, and what the 1D tile keeps of it. For two minutes it
 * leads the market read's, which opens at another minute and can have the other sign, so the headline and the block of buys
 * and sells agree. The tile keeps a move for longer, so there only a message newer than that read (`readTo`) counts.
 */
function frameDayMove(stats: LiveCoinStats | null, readTo: number, live: ChartPriceUpdate | null, confirmed: ChartPriceUpdate | null, rate: QuoteRate | null, now: number | null) {
  const move = (from: LiveCoinStats | null, forMs?: number) => streamedMove(from, from?.windows["24h"].changeBps, live, rate, now, forMs);
  const newer = statsAfterRead(stats, readTo);
  const [bps, last] = [move(stats), move(newer, TILE_OPENS_MS)];
  return { move: bps === null ? null : { bps }, last: newer && last !== null ? { bps: last, ...frameMeasuredWith(newer, confirmed) } : null };
}

/**
 * The move beside the headline's price, and the same for the 1D tile. `last` is of the last price, whose room the headline
 * keeps, out of sight, when a price ends: the tile then has the market read's own (`now`).
 */
function headlineMoves(streamed: PriceMove | null, measured: boolean, last: PriceMove | null | undefined, now: PriceMove | null | undefined) {
  if (streamed) return { shown: streamed, day: streamed.bps };
  return measured ? { shown: last, day: now?.bps } : { shown: undefined, day: undefined };
}

/**
 * The headline's price: the pool's live price once confirmed, else the last one shown, in the chosen
 * currency. `caps` turns the same price into the market cap in USD, once the read has a circulating
 * supply and a rate: never the sale's stream cap. The 24h move is the dollar price against the read's
 * price 24 hours back, or the live message's own (`frameDayMove`), so it follows each trade and quote tick; the cap moves by the same percentage.
 * `change` is undefined while a move is still on its way (the rate is read, or a day's move waits for the
 * first price, or for a read whose day open still serves), so its slot is held unseen; null when there is none (no
 * day's move, or a zero day open). `current` says whether the read still serves for no price in particular.
 */
function usePresaleHeadline(market: HomeCoinMarket, readAt: number, move: PriceMove | null | undefined, stats: LiveCoinStats | null) {
  const currency = useCoinPriceCurrency();
  const read = usePresalePoolRead(market.pool);
  const live = read?.price != null ? read : null;
  const last = useLastPrice(live?.price);
  const prices = poolPrices(market.decimals, market.quote.decimals, currency?.quoteUsd);
  const capRate = useMarketCapRate();
  const caps = capRate == null ? capRate : poolPrices(market.decimals, market.quote.decimals, capRate);
  const leads = useMarketCapLeads() === true;
  const dollars = poolPrices(market.decimals, market.quote.decimals, currency?.rate);
  const now = useServingClock(true);
  const serves = (priceAsOf?: number | null, forMs?: number) => dayOpenServes({ until: market.windows["24h"].to_ms + OPENS_SERVE_MS, priceAsOf, readAt: readAsOf(readAt, market.as_of), now, forMs });
  const current = serves();
  const measured = serves(live?.provenance.timestampMs);
  const priceMove = last != null && dollars.usd ? liveDayMove(dollars.price(last), market.windows["24h"].open_usd) : null;
  const usd = liveUsdPrice({ memeDecimals: market.decimals, quoteDecimals: market.quote.decimals }, currency, live);
  const streamed = frameDayMove(stats, market.as_of.checkpoint, live, usd?.close ?? null, currency, now);
  const lastMove = priceMove ?? move;
  const { shown, day } = headlineMoves(streamed.move, measured, lastMove, live ? lastMove : move);
  const cap = caps != null || leads;
  const waiting = (last == null && (prices.usd || cap)) || (caps == null && currency?.reading === true) || !measured;
  const change = presaleChange(market, shown, last, prices.usd, cap, waiting);
  return { currency, live, last, prices, caps, leads, priceEmpty: read?.price === null, change, current, day, usd, lastDay: streamed.last ?? saleLastDay(market, move, priceMove, live, usd !== null, serves) };
}

/**
 * The last move for the 1D tile once the headline's time is over, which serves as long as the tiles' own read and is
 * compared with it (`leadingDay`): at the live price, else, or where that is from before the market read, the read's own.
 * Only a price the tiles measure at too (`confirmed`) makes it newer than the read.
 */
function saleLastDay(market: HomeCoinMarket, own: PriceMove | null | undefined, atPrice: PriceMove | null, live: ChartPriceUpdate | null, confirmed: boolean, serves: (priceAsOf?: number | null, forMs?: number) => boolean): DayMove | undefined {
  const answer = market.as_of.checkpoint;
  const price = atPrice && live && priceCoversHeader(live, answer) ? live.provenance : null;
  if (!serves(price?.timestampMs, TILE_OPENS_MS)) return undefined;
  return { bps: (price ? atPrice : own)?.bps, answer, price: (confirmed && price?.checkpoint) || answer };
}

/** Hold the slot only if this pool's chart can deliver a move. A known move can sit beside a dashed cap. */
function presaleChange(market: HomeCoinMarket, move: PriceMove | null | undefined, last: string | null, usd: boolean, cap: boolean, waiting: boolean): PriceMoveLabel | null | undefined {
  if (move && last != null && (usd || cap)) {
    return { value: <>{shortChange(move.bps)} <span>24h</span></>, direction: priceDirection(move.bps) };
  }
  const movable = Number(market.windows["24h"].open_usd) > 0 || move != null;
  return waiting && movable && chartedPoolKey(market.pool) !== null ? undefined : null;
}

type SaleHeadline = ReturnType<typeof usePresaleHeadline>;

function SaleChartCard({ market, readAt, launchedMs, symbol, move, stats = null, activity, showCurrency, children, content }: Readonly<{
  content?: TerminalContent;
  market: HomeCoinMarket; readAt: number; launchedMs: number | null | undefined; symbol: string; move?: PriceMove | null; stats?: LiveCoinStats | null; activity: ReactNode; showCurrency: boolean; children: ReactNode;
}>) {
  const headline = usePresaleHeadline(market, readAt, move, stats);
  const returns = useCoinReturns({ coinType: market.coin_type, decimals: market.decimals, day: headline.day, lastDay: headline.lastDay, hour: headline.current ? market.windows["1h"].change_bps : null, stats, live: headline.usd, launchedMs });
  const price = <PresaleMarketPrice coinHeader={!!content} market={market} symbol={symbol} headline={headline} activity={activity} showCurrency={showCurrency}
    facts={content && <SaleHeaderFacts content={content} market={market} price={priceInView(headline.live)} charted={!showCurrency} />} />;
  const foot = <PresaleMarketMove market={market} headline={headline} />;
  if (content) return <CoinTerminal {...content} price={price} foot={foot} returns={returns} chart={children} />;
  return <div className={coinStyles.market} data-sale-market="">
    <ChartCard head={price} foot={foot}>
      <CoinPageRanges value={returns}>{children}</CoinPageRanges>
    </ChartCard>
  </div>;
}

/** The coin page's header facts on a graduated presale's header: the day's volume, liquidity, the holders, the high and the supply. */
function SaleHeaderFacts({ content, market, price, charted }: Readonly<{ content: TerminalContent; market: HomeCoinMarket | null; price: string | null; charted: boolean }>) {
  // A pool without a chart has no lifetime read to wait for.
  return <CoinHeaderFactRow facts={content.facts} coinType={charted && market ? market.coin_type : null} price={price} high={content.recordedHigh} tradeId={content.tradeId} />;
}

/** Still on its way (undefined, a skeleton), or none: the read found no price, or no chart can price the pool. */
const missingFigure = (pending: boolean, empty: boolean, uncharted: boolean) => pending && !empty && !uncharted ? undefined : NO_VALUE;

/** A price shown in the quote coin does not end the cap's own wait for its dollar rate. */
const missingCap = (missing: string | undefined, priced: boolean, rateReading = false) => priced && rateReading ? undefined : missing;

function PresaleMarketPrice({ market, symbol, headline, activity, showCurrency, coinHeader, facts }: Readonly<{
  coinHeader: boolean; facts?: ReactNode;
  market: HomeCoinMarket; symbol: string; headline: SaleHeadline; activity: ReactNode; showCurrency: boolean;
}>) {
  const { currency, live, last, prices, caps, leads, priceEmpty, change } = headline;
  const quoteSymbol = prices.usd ? undefined : market.quote.symbol;
  const shown = currency?.pending ? null : live;
  const delayed = usePriceDelay(market.coin_type, presaleDelayRead(useChartPriceRead(chartedPoolKey(market.pool)), live, market.pool?.as_of_ms));
  const held = !shown && !currency?.pending && last != null;
  const timing = {
    pending: shown ? shown.behindFence === true : [held, currency?.pending, !priceEmpty].some(Boolean),
    asOf: shown?.provenance.timestampMs,
    maxAgeMs: WORKLOAD_ROUTES.market.maxLagMs,
  };
  // While the rate is read on a page with a supply, the market cap leads as a skeleton.
  const tradeId = shown?.quiet ? null : shown?.cursor ?? null;
  // A read that found no price, or a pool without a chart (`showCurrency`), has nothing on its way.
  const missing = missingFigure(timing.pending, priceEmpty, showCurrency);
  const cap = presaleCap(caps, leads, shown, held ? last : null, tradeId, missingCap(missing, shown !== null, currency?.reading));
  return <MarketPriceRow coinHeader={coinHeader} delayed={delayed} showCurrency={showCurrency} priceNamesUnit={shown != null}
    activity={activity} facts={facts}
    timing={timing}
    price={shown ? <CoinPriceFigure price={prices.price(shown.price)} quoteSymbol={quoteSymbol} tradeId={tradeId} /> : missing}
    reserve={held ? <CoinPriceFigure price={prices.price(last)} quoteSymbol={quoteSymbol} tradeId={null} /> : null}
    cap={cap} change={change}
    holder={<SaleHolder market={market} symbol={symbol} capUsd={caps && shown ? caps.price(shown.price) : null} price={shown?.price} poolKey={shown?.poolKey} behind={shown?.behindFence} />} />;
}

/**
 * The holder's line, and the live cap handed to the trade card's Limit and DCA with the wallet's open
 * orders placed under the position, as on every coin page.
 */
function SaleHolder({ market, symbol, capUsd, price, poolKey, behind }: Readonly<{ market: HomeCoinMarket; symbol: string; capUsd: string | null; price: string | undefined; poolKey: string | undefined; behind?: boolean }>) {
  const units = { symbol, memeDecimals: market.decimals, quoteDecimals: market.quote.decimals, quoteSymbol: market.quote.symbol };
  const quotePerToken = price == null ? null : poolPrices(market.decimals, market.quote.decimals).price(price);
  const quoteUsd = useCoinPriceCurrency()?.rate ?? null;
  const orders = useCoinOrdersLink({ coinType: market.coin_type, poolKey, quoteType: market.quote.type, capUsd, quotePerToken, quoteUsd, units, behind });
  return <><HolderLine coinType={market.coin_type} capUsd={capUsd} units={units} />{orders}</>;
}

function presaleCap(caps: ReturnType<typeof usePresaleHeadline>["caps"], leads: boolean,
  shown: ReturnType<typeof usePresaleHeadline>["live"], heldPrice: string | null, tradeId: string | null, missing: string | undefined): CapFigure | null {
  if (!caps) return leads ? { figure: missing, reserve: null } : null;
  return {
    figure: shown ? <CoinCapFigure cap={caps.price(shown.price)} tradeId={tradeId} /> : missing,
    reserve: heldPrice !== null ? <CoinCapFigure cap={caps.price(heldPrice)} tradeId={null} /> : null,
  };
}

/** The 24h move and the holder's line under a phone's chart, so the figure line above it stays one line. */
function PresaleMarketMove({ market, headline }: Readonly<{ market: HomeCoinMarket; headline: SaleHeadline }>) {
  const { live, caps, change } = headline;
  // A page with a position slot shows the holder there once, from the headline.
  const slotted = useHasOrdersPlace();
  // While an older price holds, or the move is still on its way (undefined), the line keeps its space unseen, so the content below does not move.
  return <>
    {change !== null && <PriceChange change={change} held={change && !live ? true : undefined} />}
    {caps && !slotted && <HolderLine coinType={market.coin_type} capUsd={live ? caps.price(live.price) : null} />}
  </>;
}
