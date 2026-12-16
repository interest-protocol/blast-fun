"use client";

import { CoinPageWallet } from "#web/components/blast-ui/CoinPageWallet.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { PoolFeeSkeleton } from "#web/components/blast-ui/blocks/coin/PoolFeeSkeleton.tsx";
import { CoinMetadataRow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";

import { claimCue, detailCoins, playCoinCue } from "#web/components/blast-ui/coin-motion.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { FeeDestinations } from "#web/components/blast-ui/blocks/coin/FeeDestinations.tsx";
import type { FeeUnits } from "#web/components/blast-ui/blocks/coin/fee-amount.ts";
import { useCreatorRewards } from "./creator-rewards.ts";
import { WalletTradesProvider } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SUI_POOL_QUOTE, type PoolQuote } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { coinStatsOf, traderHealthOf } from "#web/components/social/app-home/trader-stats.ts";
import { frameHealth } from "./coin-checks.ts";
import { shareText } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { fdvInQuote, liveSupplyAtoms } from "@blast/core/modules/social/prices/valuation.ts";
import { exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { changeBps as priceChangeBps } from "@blast/core/modules/social/prices/change.ts";
import { coinAtPrice } from "#web/components/social/coin-home/live-market.ts";
import { InspectValue } from "#web/components/blast-ui/InspectValue.tsx";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";
import { atomsGrouped, NO_VALUE, shortAddress as shortId } from "@blast/core/web/format.ts";
import { MEME_TOTAL_SUPPLY_WHOLE_TOKENS } from "@interest-protocol/blast-sdk/launchpad";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { indexedHistoryCue, useIndexedPoolSolid } from "#web/components/social/coins/use-indexed-pool-solid.ts";
import { latestCoinTapeCue, useSharedCoinTape } from "#web/components/social/coins/use-shared-coin-tape.ts";
import { IndexedPoolTrades, useIndexedPoolTradeView } from "#web/components/social/coins/IndexedPoolTrades.tsx";
import { CoinTradeRequest, CoinTradeVisibility, type TradeSideRequest } from "#web/components/social/coins/coin-trade-visibility.ts";

import { stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { CoinPriceCurrencyProvider, useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { loadTraderProfiles } from "#web/components/launchpad/activity/trader-profiles.ts";
import { PostFollow } from "#web/components/social/post/PostFollow.tsx";
import { IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { bondPreviewContexts, useBondPreview, useBondPreviewState } from "#web/components/launchpad/trade/BondPreview.tsx";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { SectionBoundary } from "#web/components/launchpad/primitives/SectionBoundary.tsx";
import type { TerminalSlots } from "#web/components/launchpad/LaunchpadTerminal.tsx";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { allocationRows, coinIdentity, coinMarketOffline, feeRouteLabel, pageLifecycle, sectionData, venueMarketCatchingUp, venueRoute } from "#web/components/launchpad/coin/coin-view.ts";
import { coinCreatorAddress, witnessVenue, type CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import type { LaunchPageDetails } from "@blast/core/modules/launchpad-coin/transfer.ts";
import type { LegacyCoinMarket } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { GlobeIcon, TelegramIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { useCurveRecovery } from "./use-curve-recovery.ts";
import { useCoinTrade } from "./use-coin-trade.ts";
import { CoinPositionProvider, CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { HolderLine } from "./HolderLine.tsx";
import type { PoolFeeSetup } from "./CoinPoolFeeSplit.tsx";
import { useCreatorWithdrawal } from "./creator-rewards.ts";
import { CreatorFees } from "./CreatorFees.tsx";
import { ChartPriceLaunch, useChartPriceRead, type ChartPriceRead, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useTouchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { ChartLastTrade, TradeHeadline } from "#web/components/launchpad/chart/ChartLastTrade.tsx";
import { ChartMarketCapSupply, useMarketCapLeads, useMarketCapRate, type MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { formatChange, priceDirection } from "#web/components/presale-pages/sale-market-format.ts";
import { ChartTradeContext } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { legacyCoinMarketQuery } from "./bonding-client.ts";
import { useLiveListening, useLiveScreen, useReportListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { statsAfterRead, useLiveCoin, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { dayVolume } from "#web/components/social/coin-home/home-model.ts";
import { VolumeText } from "#web/components/social/coin-home/VolumeText.tsx";
import { coinsByIdsQuery } from "#web/components/social/coin-home/home-client.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { marketPoll, moveChipPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { fetchCoinMarket } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { VestedWallets } from "../../blast-ui/blocks/coin/vested-wallets.ts";
import { lockedRecipients } from "#web/lib/vesting/directory.ts";
import { useDirectory, useReleaseClock } from "../../vesting/use-directory.ts";
import { useActiveWallet } from "../use-active-wallet.ts";
import { PendingPanel } from "../../blast-ui/PendingPanel.tsx";
import { CoinVestingSummary, CoinSchedules } from "../../blast-ui/blocks/vesting/CoinVesting.tsx";
import { BuyerCheck, CoinTopTraders } from "./CoinTopTraders.tsx";
import { useListVisit, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";
import { ABSENT, type ActivityTab, ChartCard, ChecksPanel, CoinChartHeader, CoinCapFigure, CoinCover, CoinIdentityHeader, CoinPriceFigure, CoinTradingActivity, Fact, MarketOverview, MarketPriceRow, PressureBar, useLastPrice, type CapFigure, type MarketFact, type PriceMoveLabel } from "./CoinPageParts.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { ChartCoin, CoinPageRanges, type CoinReturns } from "#web/components/charts/kline/chart-coin.ts";

const ZERO = BigInt(0);
const ALL_BPS = BigInt(10_000);

function curveFeeSplit(protocolBps: string) {
  const protocol = BigInt(protocolBps);
  return [
    { label: "Creator", bps: ALL_BPS - protocol },
    { label: "Blast", bps: protocol },
  ].filter(({ bps }) => bps > ZERO).map(({ label, bps }) => `${label} ${bpsPercent(bps)}`).join(" · ");
}

function Card({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return <section className={styles.card}><h2>{title}</h2>{children}</section>;
}
function coinView(page: CoinPage, tick: Pick<NonNullable<ReturnType<typeof useCoinTrade>["tick"]>, "economics" | "progress"> | null = null) {
  const identity = coinIdentity(page);
  const curve = sectionData(page.curve);
  const coin = sectionData(page.coin);
  const fresh = page.fresh.status === "read" ? page.fresh.launch : null;
  const lifecycle = pageLifecycle(page);
  const pool = sectionData(page.venue);
  const quoteType = curve?.launch.quoteType ?? fresh?.quoteType ?? "";
  const quote = createQuoteOf(quoteType);
  const quoteKey = quote?.symbol === "SUI" ? "sui" : quote?.symbol === "USDC" ? "usdc" : quoteType;
  const quoteMark = <QuoteMark coinType={quoteType} coinKey={quoteKey} symbol={identity.quoteSymbol} />;
  const venue = venueRoute(page)?.venue ?? (curve ? witnessVenue(curve.launch.launch.migrationWitness) : null);
  const inputs = tick?.economics?.inputs ?? curve?.launch.economics.inputs;
  const economics = lifecycle === "migrated" || page.source.kind === "venue" ? pool?.economics : tick?.economics ?? curve?.launch.economics;
  const memeDecimals = economics ? Number(economics.inputs.memeDecimals) : identity.memeDecimals;
  const quoteDecimals = economics?.inputs.quoteDecimals != null ? Number(economics.inputs.quoteDecimals) : identity.quoteDecimals;
  const amount = (value: bigint, decimals = quoteDecimals) => <span className={styles.amount}>{decimals === null ? NO_VALUE : <>{formatAmountShort(value, decimals)}{quoteMark}</>}</span>;
  const progress = tick?.progress ?? (curve?.progressBps == null ? null : Math.min(100, Math.max(0, Number(curve.progressBps) / 100)));
  return { identity, curve, coin, fresh, quoteMark, amount, lifecycle, venue, inputs, economics, progress, pool, memeDecimals, quoteDecimals };

}
type View = ReturnType<typeof coinView>;

function statusLabel(lifecycle: View["lifecycle"], confirmed: boolean) {
  switch (lifecycle) {
    case "migrated": return "Graduated";
    case "migration_ready": return "Graduating";
    case "opening_round": return "Opening round";
    default: return confirmed ? "Bonding" : "Unconfirmed";
  }
}

function launchWallet(page: CoinPage) {
  return page.coin.state === "available" || page.coin.state === "stale" ? page.coin.data.launcher : null;
}

function CreatorByline({ page, handle, callsign }: Readonly<{ page: CoinPage; handle?: string; callsign?: string | null }>) {
  const launcher = launchWallet(page);
  const creator = coinCreatorAddress(page);
  const wallet = launcher ?? creator;
  if (!wallet) return null;
  const name = callsign ? `@${callsign}` : handle ? `@${handle}` : (wallet === creator && page.creatorName) || shortId(wallet);
  return <span className={styles.creator}>
    <CopyAddress inline value={wallet} label={launcher ? "Dev" : "Creator"} copyLabel="Copy creator wallet address" name={name} />
  </span>;
}

function Identity({ page, view, details, verified, compact }: Readonly<{ page: CoinPage; view: View; details: LaunchPageDetails | null; verified: boolean; compact: boolean }>) {
  const { identity, lifecycle } = view;
  return <CoinIdentityHeader
    coin={{ key: identity.coinType ?? page.launchId, coinType: identity.coinType ?? undefined, iconUrl: identity.iconUrl || details?.iconUrl || null, round: false }}
    name={identity.name ?? identity.symbol}
    symbol={identity.symbol}
    status={compact ? "" : statusLabel(lifecycle, page.confirmed)}
    graduated={lifecycle === "migrated"}
    mark={<><CoinIdentityMarks coinName={identity.name ?? identity.symbol} verified={verified} postQuantum={details?.postQuantum} />{compact && view.venue ? <DexIdentity venue={view.venue} iconOnly size={16} /> : null}</>}
    compact={compact}
    metadataInChart={compact}
  >
    <CreatorByline page={page} />
  </CoinIdentityHeader>;
}

function QuoteMark({ coinType, coinKey, symbol }: Readonly<{ coinType: string; coinKey: string; symbol: string }>) {
  return <><CoinMark coin={{ key: coinKey, coinType, round: true, iconUrl: null, symbol }} size={18} /><span>{symbol}</span></>;
}

type PriceUnits = Readonly<{ symbol: string; memeDecimals: number; quoteDecimals: number; quoteSymbol: string; quoteMark: ReactNode }>;

function priceUnits(view: View): PriceUnits | null {
  const { memeDecimals, quoteDecimals, quoteMark, identity } = view;
  return memeDecimals === null || quoteDecimals === null ? null : {
    symbol: identity.symbol, memeDecimals, quoteDecimals, quoteSymbol: identity.quoteSymbol, quoteMark,
  };
}

function PriceValue({ units, price: rawPrice, tradeId }: Readonly<{ units: PriceUnits; price: string; tradeId: string | null }>) {
  const { memeDecimals, quoteDecimals, quoteMark, quoteSymbol } = units;
  const currency = useCoinPriceCurrency();
  const prices = poolPrices(memeDecimals, quoteDecimals, currency?.quoteUsd);
  if (currency?.pending) return NO_VALUE;
  return <CoinPriceFigure price={prices.price(rawPrice)} tradeId={tradeId} quoteSymbol={prices.usd ? undefined : quoteSymbol} quoteMark={quoteMark} />;
}

/** The coin's supply in circulation (Home's curve supply), or null when the page has none. */
function circulatingSupply(view: View): MarketCapSupply | null {
  const atoms = liveSupplyAtoms(view.economics?.inputs);
  return atoms === null || view.memeDecimals === null ? null : { atoms, decimals: view.memeDecimals };
}

/** The 24h price change, from the coin's live stats: undefined while it is still read, null when there is none. */
function dayPriceChange(changeBps: number | null | undefined): PriceMoveLabel | null | undefined {
  if (changeBps == null) return changeBps;
  return { value: <>{formatChange(changeBps)} <span>24h<span className="sr"> price</span></span></>, direction: priceDirection(changeBps) };
}

/**
 * The market cap leads once the page has a supply and a rate, and as a dash while that rate is read; the
 * price stays small under it in the chosen currency. Without either, the price leads, as on a coin with no supply.
 */
function useCapFigure(units: PriceUnits | null, price: string | null | undefined, last: string | null, tradeId: string | null): Readonly<{ cap: CapFigure | null | undefined; capUsd: string | null }> {
  const capRate = useMarketCapRate();
  const leads = useMarketCapLeads();
  if (!leads || !units) return { cap: capRate === undefined ? undefined : null, capUsd: null };
  if (capRate == null) return { cap: { figure: NO_VALUE, reserve: null }, capUsd: null };
  const caps = poolPrices(units.memeDecimals, units.quoteDecimals, capRate);
  return {
    cap: {
      figure: price == null ? NO_VALUE : <CoinCapFigure cap={caps.price(price)} tradeId={tradeId} />,
      reserve: price == null && last != null ? <CoinCapFigure cap={caps.price(last)} tradeId={null} /> : null,
    },
    capUsd: price == null ? null : caps.price(price),
  };
}

/** Request the weekly comparison with the existing market read. Keep the legacy response cache separate. */
function useCoinReturns(coinType: string | null, day: number | null | undefined, chart: ReactNode, stats: LiveCoinStats | null,
  price: ChartPriceRead | null, units: PriceUnits | null): CoinReturns {
  const rate = useCoinPriceCurrency()?.rate;
  const { data, isError } = useQuery({
    queryKey: [...queryKeys.home.all, "market", coinType, "returns"],
    queryFn: ({ signal }) => fetchCoinMarket(coinType ?? "", signal, true),
    enabled: !!chart && coinType !== null,
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: moveChipPoll(),
  }, useAppQueryClient());
  const market = !isError && coinType !== null && data?.coin_type === coinType ? data : null;
  return marketReturns(market, stats, day, latestClose(market, units, rate, price));
}

type ReturnsMarket = Awaited<ReturnType<typeof fetchCoinMarket>> | null;

function latestClose(market: ReturnsMarket, units: PriceUnits | null, rate: string | null | undefined, price: ChartPriceRead | null) {
  // The reader publishes short windows. For longer windows keep the indexed
  // open, and reprice it on each newer close without fetching per trade.
  const asOf = price?.provenance.timestampMs;
  const prices = units && rate ? poolPrices(units.memeDecimals, units.quoteDecimals, rate) : null;
  return prices?.usd && price?.price != null && !price.behindFence && asOf != null && market
    && asOf >= (market.price_as_of_ms ?? market.clock_ms) ? prices.price(price.price) : null;
}

function marketReturns(market: ReturnsMarket, stats: LiveCoinStats | null, day: number | null | undefined, close: string | null): CoinReturns {
  const move = (open?: string | null, indexed?: number | null) => priceChangeBps(close, open ?? null) ?? indexed ?? null;
  const hourly = market?.windows["1h"];
  const daily = market?.windows["24h"];
  return {
    "1h": stats?.windows["1h"].changeBps ?? move(hourly?.open_usd, hourly?.change_bps),
    "6h": stats?.windows["6h"].changeBps ?? move(market?.open_6h_usd, market?.change_6h_bps),
    "24h": day ?? stats?.windows["24h"].changeBps ?? move(daily?.open_usd, daily?.change_bps),
    "7d": move(market?.open_7d_usd, market?.change_7d_bps),
    all: move(market?.launch_usd, market?.change_launch_bps),
  };
}

function MarketPrice({ units, read, tradeId = null, activity, showCurrency, changeBps, coinType = null }: Readonly<{
  units: PriceUnits | null; read: ChartPriceRead | null; tradeId?: string | null; activity?: ReactNode; showCurrency?: boolean;
  changeBps?: number | null; coinType?: string | null;
}>) {
  const price = read?.price;
  const last = useLastPrice(price);
  const currency = useCoinPriceCurrency();
  const { cap, capUsd } = useCapFigure(units, price, last, tradeId);
  const pending = !read || (read.price !== null && (read.behindFence === true || !units || currency?.pending === true));
  const asOf = read?.price === null && read.coveredByLive ? undefined : read?.provenance.timestampMs;
  return <MarketPriceRow coinHeader priceLabel="Current pool price" price={price != null && units ? <PriceValue units={units} price={price} tradeId={tradeId} /> : NO_VALUE}
    reserve={price == null && last != null && units ? <PriceValue units={units} price={last} tradeId={null} /> : null}
    timing={{ pending, asOf, maxAgeMs: WORKLOAD_ROUTES.market.maxLagMs }}
    cap={cap} change={cap ? dayPriceChange(changeBps) : null} holder={<HolderLine coinType={coinType} capUsd={capUsd} units={units} />}
    activity={activity} showCurrency={showCurrency} />;
}

/** The pool headline and the daily shortcut use the same repriced Home row. */
function PoolTerminal({ price, venue, streamed, streamJoining, returns, ...panel }: Readonly<{
  venue?: string;
  price: Parameters<typeof MarketPrice>[0] & { coinType: string | null };
  streamed: LiveCoinStats | null; streamJoining: boolean;
}> & Omit<Parameters<typeof CoinTerminal>[0], "price">) {
  const read = price.read?.price != null ? price.read : null;
  const changeBps = useHomeDayChange(price.coinType, streamed, price.units, read, streamJoining);
  return <CoinTerminal {...panel} price={<>
      {venue && !read && <span className={styles.emptyVenue}><DexIdentity venue={venue} size={18} /></span>}
      <MarketPrice {...price} changeBps={changeBps} />
    </>}
    returns={{ ...returns, "24h": changeBps ?? undefined }} />;
}

/** The live holder count once a frame carries one; otherwise the read's, so a frame without holders hides no count. */
function shownHolders(stats: LiveCoinStats | null, read: number | null | undefined): number | null {
  return stats?.holders ?? read ?? null;
}

// The chart close prices both supplies. Before the chart answers, keep the
// curve's own quote or the venue's latest indexed valuation.
function useDisplayedFdv(view: View, close: ChartPriceUpdate | null) {
  const price = close?.price ?? (view.lifecycle === "migrated" ? null : view.economics?.price);
  const rate = exactDecimal(useCoinPriceCurrency()?.rate);
  const inputs = view.economics?.inputs;
  const quoted = fdvInQuote(price, inputs?.currencySupply, inputs?.quoteDecimals);
  return quoted && rate ? exactText(multiplyExact(quoted, rate)) : null;
}

/**
 * `stats` is the coin's live `coin_stats`, newer than the page's read: its holder count moves on each trade.
 * `streamed` is every frame, so the 24h volume Home shows takes the newest one over Home's read.
 */
function ProgressFacts({ view, tradeId, stats, streamed, displayedFdv }: Readonly<{ view: View; tradeId: string | null; stats: LiveCoinStats | null; streamed: LiveCoinStats | null; displayedFdv: string | null }>) {
  const { coin, venue, lifecycle } = view;
  const holders = shownHolders(stats, coin?.stats.holders);
  const market = useHomeCoinMarket(view.identity.coinType, streamed);
  // The same five the graduated page reads, so one coin does not describe itself two ways as it
  // crosses.
  //
  // `null` and `undefined` are not the same absence, and the row turns on the difference. `null` is
  // a cell this coin can never fill -- a curve coin has no pool, so Liquidity has nothing to say and
  // goes. `undefined` is a figure that has not arrived: that cell stays, holding its place with a
  // dash, because dropping it and putting it back when the read lands is what moved the chart 0.17
  // on a graduated coin whose liquidity was missing.
  const facts = marketFacts(market, holders, poolFacts(view), displayedFdv ?? market.fdvUsd ?? null).filter((fact) => fact.value !== null);
  if (facts.length === 0 && !venue) return null;
  return <dl className={styles.stats}>
    {facts.map(({ label, value, timing }) => (
      <Fact key={label} label={label} timing={timing}>
        {value === undefined ? ABSENT : label === "24h volume" ? value : <LiveFigureCue tradeId={tradeId} value={String(value)}>{value}</LiveFigureCue>}
      </Fact>
    ))}
    {venue ? <Fact label={lifecycle === "migrated" ? "Trading on" : "Graduates to"}><DexIdentity venue={venue} size={18} /></Fact> : null}
  </dl>;
}

/**
 * A curve with nothing left to raise. At module scope because the React Compiler does not accept a
 * BigInt literal inside a component, which is why `CoinOverview` keeps its own `0n` out here too.
 */
const NOTHING_LEFT = 0n;

/**
 * How far the curve has filled: the board's own block (`.gr` in `Coin.dc.html`).
 *
 * The percentage leads and the amount still to go sits against it, because the question a trader
 * asks a bonding coin is how close it is, not how much has been paid in. The bar takes one of four
 * tiers, and the last is gold: the board's tiers are Home's ring, so a coin reads the same colour
 * on the list it came from and the page it opens.
 *
 * The board draws the bar by setting `--p` on the element. Production sends
 * `style-src-attr 'unsafe-hashes'` with a single allowed hash (`web-security/browser-policy.ts`),
 * so an inline custom property is dropped on the way out and the bar would be empty in the server's
 * HTML and snap to length at hydration. A `rect`'s `width` is a real attribute, so the bar is its
 * true length in the first paint. The look is the board's.
 */
function bondPercent(progress: number) {
  return `${progress.toLocaleString("en-US", { maximumFractionDigits: progress > 99.9 || progress < 0.1 ? 2 : 1 })}%`;
}

function RaiseProgress({ view, tradeId }: Readonly<{ view: View; tradeId: string | null }>) {
  const { inputs, amount, progress } = view;
  const projected = useBondPreview(inputs?.quoteReserve, inputs?.graduationTarget);
  if (view.lifecycle === "migration_ready") return <div className={styles.migrationState}><strong>Graduation target reached</strong><span>Migration pending</span></div>;
  if (inputs?.quoteReserve == null || inputs.graduationTarget === null) return null;
  const percent = progress === null ? null : bondPercent(progress);
  const left = inputs.graduationTarget - inputs.quoteReserve;
  const filling = left > NOTHING_LEFT;
  return <div className={styles.bond}>
    <div className={styles.bondTop}>
      <span className={styles.bondLead}>
        {percent && <b className={styles.bondPercent}><LiveFigureCue tradeId={tradeId} value={percent}>{percent}</LiveFigureCue></b>}
        <span className={styles.bondWord}>bonded</span>
        {projected !== null && progress !== null && projected > progress && <span className={styles.bondWord}>→ {projected}% est.</span>}
      </span>
      <span className={styles.bondLeft}>
        <b>{filling ? <>{amount(left)} left</> : "Filled"}</b>
        <span>{filling ? <>of {amount(inputs.graduationTarget)}</> : "Migrating"}</span>
      </span>
    </div>
    {progress === null ? null : <BondBar percent={progress} projected={projected} />}
  </div>;
}

/** The four tiers the board and Home's ring share: the last one is the coin about to graduate. */
function bondTier(percent: number): string {
  if (percent < 25) return "1";
  if (percent < 70) return "2";
  return percent < 90 ? "3" : "4";
}

function BondBar({ percent, projected }: Readonly<{ percent: number; projected: number | null }>) {
  return <span className={styles.bondBar} data-tier={bondTier(percent)} role="progressbar"
    aria-label="Bonding progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
    <svg aria-hidden="true" className={styles.bondTrack} viewBox="0 0 100 1" preserveAspectRatio="none">
      {projected !== null && projected > percent && <rect className={styles.bondFill} opacity=".45" x={percent} y="0" width={projected - percent} height="1" />}
      <rect className={styles.bondFill} x="0" y="0" width={Math.min(100, Math.max(0, percent))} height="1" />
    </svg>
  </span>;
}

const PoolFeeSplit = lazy(() => import("./CoinPoolFeeSplit.tsx").then(({ CoinPoolFeeSplit }) => ({ default: CoinPoolFeeSplit })));

const DETAIL_TABS = [["supply", "Supply"], ["curve", "Curve"], ["fees", "Fees"]] as const;

function CoinDetails({ view, details, graduated, launchId, poolFees, expected }: Readonly<{
  expected: ExpectedDeployment | null;
  launchId: string; poolFees?: PoolFeeSetup | null;
  view: View; details: LaunchPageDetails | null; graduated: boolean;
}>) {
  const id = useId();
  const [selected, select] = useState<(typeof DETAIL_TABS)[number][0]>("supply");
  const [feesOpened, setFeesOpened] = useState(false);
  const cover = details?.cover && <CoinCover cover={details.cover} />;
  const about = <AboutCard details={details} view={view} />;
  if (!view.curve && (!graduated || !poolFees)) return <>{cover}{about}</>;
  const tabs = DETAIL_TABS.filter(([key]) => key === "fees" || (!!view.curve && (!graduated || key !== "curve")));
  const tab = tabs.some(([key]) => key === selected) ? selected : tabs[0]![0];
  const liveSplit = poolFees && view.lifecycle === "migrated" && (feesOpened || tab === "fees")
    ? <Suspense fallback={<PoolFeeSkeleton />}>
      <PoolFeeSplit {...poolFees} launchId={launchId} open={tab === "fees"} memeSymbol={view.identity.symbol} quoteSymbol={view.identity.quoteSymbol} />
    </Suspense> : null;
  const panels = {
    supply: <><AllocationCard view={view} />{graduated && <LaunchHistory view={view} />}{about}</>,
    curve: <TermsCard view={view} />,
    fees: <>
      {tab === "fees" && <CoinFeeTotals launchId={launchId} expected={expected} graduated={graduated}
        units={{ ...view.identity, memeDecimals: view.memeDecimals, quoteDecimals: view.quoteDecimals }} />}
      <FeesCard view={view} liveSplit={liveSplit} open={tab === "fees"} config={poolFees?.config} />
    </>,
  };
  return <section className={styles.card} data-coin-surface="" aria-label="Coin details">
    {cover}
    <SegTabs aria-label="Coin details" size="lg" items={tabs.map(([value, label]) => ({
      value, label, id: id + value, "aria-controls": id + value + "-panel",
    }))} value={tab} onValueChange={(next) => {
        if (next === "fees") setFeesOpened(true);
        select(next);
      }} />
    {tabs.map(([key]) => <div key={key} className={styles.detailPanel} data-kind={key} role="tabpanel" hidden={key !== tab}
      id={id + key + "-panel"} aria-labelledby={id + key}>{panels[key]}</div>)}
    {!view.curve && about}
  </section>;
}

function CoinAge({ at }: Readonly<{ at: number | bigint | string }>) {
  const now = useChartClock(60_000, true);
  const age = now === null ? null : Math.max(0, now - Number(at));
  const unit = age === null ? undefined : [
    [365 * 86_400_000, "year"], [30 * 86_400_000, "month"], [86_400_000, "day"], [3_600_000, "hour"], [60_000, "minute"],
  ] as const;
  const scale = unit?.find(([ms]) => age !== null && age >= ms);
  const count = scale && age !== null ? Math.floor(age / scale[0]) : 0;
  const since = scale ? count + " " + scale[1] + (count === 1 ? "" : "s") + " ago" : "just now";
  return <div className={styles.coinAge}>
    <span>Launched{age === null ? "" : " " + since}</span>
    <DateStamp at={at} label="creation date" />
  </div>;
}

function AllocationCard({ view }: Readonly<{ view: View }>) {
  const { curve, identity, lifecycle, fresh } = view;
  if (!curve) return null;
  const graduated = lifecycle === "migrated";
  const { launch, economics } = curve;
  const { symbol } = identity;
  const decimals = launch.economics.inputs.memeDecimals;
  const memeDecimals = Number(decimals);
  const initialSupply = fresh?.atomicSupply ?? MEME_TOTAL_SUPPLY_WHOLE_TOKENS * BigInt(10) ** decimals;
  const migration = graduated ? launch.migration : null;
  const recipients = allocationRows(curve.plan);
  const portions = [
    { key: "curve", label: "Bonding curve", bps: curve.plan.curveMemeBps },
    { key: "pool", label: "Liquidity pool", bps: curve.plan.lpMemeBps },
    { key: "protocol", label: "Blast", bps: curve.plan.protocolMemeBps },
    ...recipients.map(row => ({ key: row.key, label: shortId(row.recipient.destination), bps: row.memeBps })),
  ];
  const allocated = portions.reduce((total, part) => total + part.bps, ZERO);
  const sold = economics && migration ? economics.curveMeme - migration.disposedMeme : null;
  const amount = (n: bigint) => <InspectValue value={atomsGrouped(n, memeDecimals) + " " + symbol} label="full token amount">
    <span className={styles.supplyAmount}>{compactTradeValue({ n, scale: memeDecimals }, symbol)}</span>
  </InspectValue>;
  return <Card title="Tokenomics">
    <CoinAge at={launch.createdAtMs} />
    <dl className={styles.facts}>
      <Fact label="Initial supply">{amount(initialSupply)}</Fact>
      {sold !== null && <Fact label="Sold on the curve">{amount(sold)}</Fact>}
      {migration && migration.disposedMeme > ZERO && <Fact label={migration.totalSupplyAfter < initialSupply ? "Burned at graduation" : "Sent to the burn address at graduation"}>
        {amount(migration.disposedMeme)}
      </Fact>}
      {migration && <Fact label="After graduation">{amount(migration.totalSupplyAfter)}</Fact>}
    </dl>
    <p className={styles.splitTitle}>Initial allocation</p>
    <div className={styles.breakdown}>
      <div className={styles.allocation} aria-hidden="true">
        <svg viewBox="0 0 120 120" fill="none" strokeWidth="14">
          {portions.map(({ bps, key }, i) => <circle key={key} cx="60" cy="60" r="52" pathLength="10000"
            strokeDasharray={String(bps) + " 10000"} transform="rotate(-90 60 60)"
            strokeDashoffset={-Number(portions.slice(0, i).reduce((sum, part) => sum + part.bps, ZERO))} />)}
        </svg>
        <strong>{bpsPercent(allocated)}</strong>
      </div>
      <dl className={styles.legend}>
        {portions.map(({ key, label, bps }) => <Fact key={key} label={label}>{bpsPercent(bps)}</Fact>)}
      </dl>
    </div>
    {!graduated && economics && <dl className={styles.facts}>
      <Fact label="Projected sales at graduation">{amount(economics.curveMemeReleased)}</Fact>
    </dl>}
  </Card>;
}

function CoinFeeTotals({ launchId, expected, units, graduated }: Readonly<{
  launchId: string; expected: ExpectedDeployment | null; units: FeeUnits; graduated: boolean;
}>) {
  // The Fees tab shares the creator panel's public query and only mounts when selected.
  const read = useCreatorRewards(launchId, expected, true, false);
  const fees = read.data?.rewards;
  const failed = read.isError || (fees && (fees.coin !== units.coinType || fees.quote !== units.quoteType));
  return <FeeDestinations rewards={fees} units={units} graduated={graduated} fetching={read.isFetching}
    retry={failed ? () => void read.refetch() : undefined} />;
}

type FeeProjection = Awaited<ReturnType<typeof import("./read-launch-policy.ts").readLaunchPolicy>>;

function FeesCard({ view, liveSplit, config, open }: Readonly<{
  view: View; liveSplit: ReactNode; config?: PoolFeeSetup["config"]; open: boolean;
}>) {
  const policy = view.coin?.feePolicy;
  if (open && config && view.curve && view.lifecycle !== "migrated" && (!policy?.curve || !policy.lp)) {
    return <ProjectedFees view={view} config={config} />;
  }
  return <FeeBreakdown view={view} liveSplit={liveSplit} />;
}

async function loadFeeProjection(config: PoolFeeSetup["config"]) {
  const { readLaunchPolicy } = await import("./read-launch-policy.ts");
  return readLaunchPolicy(config);
}

function ProjectedFees({ view, config }: Readonly<{ view: View; config: PoolFeeSetup["config"] }>) {
  const defaults = useQuery({
    queryKey: ["coin-launch-policy", config.network, config.baseUrl, config.manifest.packages.launchpad.packageId],
    queryFn: () => loadFeeProjection(config),
    staleTime: 60_000,
    retry: false,
  }, useAppQueryClient());
  return <FeeBreakdown view={view} liveSplit={null} projection={defaults.data} status={
    defaults.isFetching ? <span role="status">Checking fee policy…</span> :
      defaults.isError && <p role="status">Fee policy check failed. <KitButton variant="text" onClick={() => void defaults.refetch()}>Retry</KitButton></p>
  } />;
}

function FeeBreakdown({ view, liveSplit, projection, status }: Readonly<{
  view: View; liveSplit: ReactNode; projection?: FeeProjection; status?: ReactNode;
}>) {
  const { curve, coin } = view;
  if (!curve && !liveSplit) return null;
  const policy = coin?.feePolicy;
  const graduated = view.lifecycle === "migrated";
  const curvePolicy = graduated ? null : policy?.curve ?? projection?.curve;
  const lp = policy?.lp ?? projection?.lp;
  return (
    <Card title={graduated ? "Pool fees" : "Fee breakdown"}>
      <LaunchFeeFacts view={view} curveShare={curvePolicy?.protocol_bps} />
      {!graduated && <p className={styles.splitTitle}>Projected pool fees after graduation</p>}
      {status}
      {!liveSplit && !lp && !status && <p className={styles.note}>{graduated
        ? "Blast’s current share couldn’t be verified. The split below is from launch."
        : "Blast’s pool share is set at graduation."}</p>}
      {liveSplit ?? <PoolProjection view={view} lp={lp} />}
    </Card>
  );
}

function LaunchFeeFacts({ view, curveShare }: Readonly<{ view: View; curveShare?: string }>) {
  const graduated = view.lifecycle === "migrated";
  const { curve } = view;
  const poolFeeRate = curve?.launch.launch.poolFeeRate ?? null;
  return <dl className={styles.facts}>
    {graduated && poolFeeRate !== null && <Fact label="Pool trading fee">{Number(poolFeeRate) / 10_000}%</Fact>}
    {curveShare && <Fact label="Curve fees">{curveFeeSplit(curveShare)}</Fact>}
    {!graduated && curve && <Fact label="At graduation">{bpsPercent(curve.plan.lpQuoteBps)} pool · {bpsPercent(curve.plan.protocolQuoteBps)} Blast</Fact>}
  </dl>;
}

function PoolProjection({ view, lp }: Readonly<{ view: View; lp?: FeeProjection["lp"] | null }>) {
  const { identity } = view;
  const equalShare = lp && lp.quote_bps === lp.meme_bps ? BigInt(lp.quote_bps) : null;
  return <>
    {lp && <dl className={styles.facts}>
      {equalShare !== null ? <Fact label="Blast’s share of pool fees">{bpsPercent(equalShare)}</Fact> : <>
        {BigInt(lp.quote_bps) > ZERO && <Fact label={`Blast’s share of pool fees (${identity.quoteSymbol})`}>{bpsPercent(BigInt(lp.quote_bps))}</Fact>}
        {BigInt(lp.meme_bps) > ZERO && <Fact label={`Blast’s share of pool fees (${identity.symbol})`}>{bpsPercent(BigInt(lp.meme_bps))}</Fact>}
      </>}
    </dl>}
    <LaunchFeeRoutes view={view} share={equalShare} />
  </>;
}

function LaunchFeeRoutes({ view, share }: Readonly<{ view: View; share: bigint | null }>) {
  const graduated = view.lifecycle === "migrated";
  const heading = share === null ? "Pool fees after Blast’s share" : "Split of the remaining " + bpsPercent(ALL_BPS - share);
  const routes = view.curve?.split.routes.filter(({ bps }) => bps > ZERO);
  if (!routes?.length || share === ALL_BPS) return null;
  return <>
    <p className={styles.splitTitle}>{graduated ? "Pool fees after Blast’s share at launch" : heading}</p>
    <dl className={styles.facts}>
      {routes.map(({ destination, bps }) => (
        destination.kind === "Address" ? <div key={destination.address}>
          <dt><CopyAddress value={destination.address} inline copyLabel="Copy fee recipient address" /></dt>
          <dd>{bpsPercent(bps)}</dd>
        </div> : <Fact key={destination.kind} label={feeRouteLabel(destination)}>
          {bpsPercent(bps)}
        </Fact>
      ))}
    </dl>
  </>;
}

function LaunchHistory({ view }: Readonly<{ view: View }>) {
  const { curve, inputs, amount, fresh, identity } = view;
  if (!curve || !inputs) return null;
  return <section aria-label="Launch history" className={styles.launchHistory}>
    <h3 className={styles.splitTitle}>Launch history</h3>
    <dl className={styles.facts}>
      {curve.launch.migration && <Fact label="Graduated"><DateStamp at={curve.launch.migration.timestampMs} label="graduation date" /></Fact>}
      {inputs.graduationTarget !== null ? <Fact label="Graduation target">{amount(inputs.graduationTarget)}</Fact> : null}
      {inputs.virtualQuote !== null ? <Fact label="Virtual liquidity">{amount(inputs.virtualQuote)}</Fact> : null}
      <Fact label="Funds raised">{bpsPercent(curve.plan.lpQuoteBps)} pool · {bpsPercent(curve.plan.protocolQuoteBps)} Blast</Fact>
      {fresh ? <><Fact label={`Curve trading fee (${identity.quoteSymbol})`}>{bpsPercent(fresh.quoteFeeBps)}</Fact><Fact label={`Curve trading fee (${identity.symbol})`}>{bpsPercent(fresh.memeFeeBps)}</Fact></> : null}
    </dl>
  </section>;
}

function TermsCard({ view }: Readonly<{ view: View }>) {
  const { curve, inputs, amount, fresh, lifecycle, identity } = view;
  if (!curve || !inputs) return null;
  const poolFeeRate = curve.launch.launch.poolFeeRate;
  return (
<Card title="Bonding curve"><dl className={styles.facts}>
            {inputs.virtualQuote !== null ? <Fact label="Virtual liquidity">{amount(inputs.virtualQuote)}</Fact> : null}
            {inputs.graduationTarget !== null ? <Fact label="Graduation target">{amount(inputs.graduationTarget)}</Fact> : null}
            {lifecycle !== "migrated" && poolFeeRate !== null ? <Fact label="Pool trading fee">{Number(poolFeeRate) / 10_000}%</Fact> : null}
            {fresh ? <><Fact label={`Trading fee (${identity.quoteSymbol})`}>{bpsPercent(fresh.quoteFeeBps)}</Fact><Fact label={`Trading fee (${identity.symbol})`}>{bpsPercent(fresh.memeFeeBps)}</Fact></> : null}
          </dl></Card>
  );
}

function AboutCard({ details, view }: Readonly<{ details: LaunchPageDetails | null; view: View }>) {
  const tagline = details?.tagline.trim();
  const description = view.curve?.launch.metadata?.description?.trim();
  if (!tagline && !description) return null;
  return <section className={styles.projectDescription}>
    <h3 className={styles.splitTitle}>About {view.identity.name || view.identity.symbol}</h3>
    {tagline && <p className={styles.tagline}>{tagline}</p>}
    {description && description !== tagline && <p>{description}</p>}
  </section>;
}

function AboutLinks({ links }: Readonly<{ links: LaunchPageDetails["links"] }>) {
  return <div className={styles.links}>
    {links.map((link) => (
      <ButtonLink href={link.url} key={link.label} rel="noopener noreferrer" size="sm" target="_blank">
        {link.label === "Telegram" ? <TelegramIcon /> : null}
        {link.label}
      </ButtonLink>
    ))}
  </div>;
}

function CoinPageHeader({ page, view, details, verified, marketCatchingUp, compact }: Readonly<{
  page: CoinPage; view: View; details: LaunchPageDetails | null; verified: boolean; marketCatchingUp: boolean; compact: boolean;
}>) {
  return <>
    <PageBack header />
    <CoinPageWallet />
    {!compact && <Identity page={page} view={view} details={details} verified={verified} compact={false} />}
    {!page.confirmed ? <EmptyState framed title="Launch could not be confirmed" role="alert" action={<ButtonLink href={`/coin/${page.launchId}`}>Reload</ButtonLink>}>The launch could not be read. Try again in a moment.</EmptyState> : null}
    {!marketCatchingUp && (page.curve.state === "stale" || page.coin.state === "stale" || page.venue?.state === "stale") ? <p className={styles.notice} role="status">Market data is delayed. Trading availability follows the latest chain read.</p> : null}
    {page.conflict && !marketCatchingUp ? <p className={styles.notice} role="status">The index is catching up with this launch. Trading follows its current chain state.</p> : null}
  </>;
}

/** The live screen's note while its stream has not been live for a while; the numbers shown stay as they were. */


/**
 * Re-reads the page once when the stream reports a new lifecycle for the coin (a curve that migrated):
 * the live screen has no refresh timer to find it.
 */
function LifecycleRefresh({ lifecycle, initial }: Readonly<{ lifecycle: string | null; initial: View["lifecycle"] }>) {
  const router = useRouter();
  const first = useRef<string | null>(initial ?? null);
  useEffect(() => {
    if (lifecycle === null) return;
    if (first.current === null) first.current = lifecycle;
    else if (first.current !== lifecycle) {
      first.current = lifecycle;
      router.refresh();
    }
  }, [lifecycle, router]);
  return null;
}

function indexedMarketTiming(page: CoinPage, graduated: boolean) {
  const parts = [graduated ? page.venue : page.curve, page.coin];
  const stamps = parts.flatMap((part) => part?.provenance?.timestampMs ?? []);
  return {
    "data-timing-state": parts.some((part) => part?.state !== "available" && part?.state !== "empty") ? "pending" : "settled",
    "data-timing-as-of": stamps.length ? Math.min(...stamps) : undefined,
  };
}

function celebrateMigration(coin: string) {
  const row = Array.from(document.querySelectorAll<HTMLElement>("[data-coin-identity]"))
    .find(node => detailCoins.get(node) === coin && node.getClientRects().length);
  if (row && claimCue(coinKey(coin) ?? coin, "graduation")) playCoinCue(row, "graduation");
}

/**
 * The coin's live stats, and whether the page is listening for them.
 *
 * This is the page's reporter. It no longer has to be the only one -- `useReportListening` counts
 * its callers, so one leaving does not speak for the rest -- but it stays the only one here because
 * there is nothing for a second to add: anything else wanting the same stats takes them from the
 * same tab socket with `useLiveCoin` directly, as the Checks panel does, and a socket already open
 * is not opened twice.
 */
function useConfirmedCoinStats(coin: string | null, confirmed: boolean, poolKey: string | null, checkpoint: number | null, expected: ExpectedDeployment | null) {
  const liveOn = useLiveScreen() && expected !== null && confirmed;
  const live = useLiveCoin({ coin, pools: poolKey ? [poolKey] : [], expected, enabled: liveOn, onMigration: celebrateMigration });
  useReportListening(live.live);
  return { liveOn, live, stats: statsAfterRead(live.stats, checkpoint) };
}

function useMarketFigures(page: CoinPage, snapshot: View, poolKey: string | null, checkpoint: number | null, expected: ExpectedDeployment | null) {
  const { tick, missing, lastTrade, receivedAt } = useCoinTrade(snapshot.identity.coinType, poolKey, checkpoint);
  const { liveOn, live, stats } = useConfirmedCoinStats(snapshot.identity.coinType, page.confirmed, poolKey, checkpoint, expected);
  const graduated = snapshot.lifecycle === "migrated";
  const repair = useCurveRecovery({
    launchId: page.launchId, coin: snapshot.identity.coinType, expected, checkpoint,
    tick: tick?.checkpoint, progress: tick?.progress ?? snapshot.progress, stats,
    gap: Math.max(live.lastEvent ?? 0, missing ?? 0),
    enabled: !graduated && live.live && poolKey === `blast_curve:${page.launchId}`,
  });
  const lifecycle = stats?.lifecycle && stats.checkpoint >= (repair?.checkpoint ?? 0) ? stats.lifecycle : repair?.lifecycle ?? null;
  const figures = repair && repair.lifecycle !== "migrated" ? repair : tick;
  const view = !graduated && figures ? coinView(page, figures) : snapshot;
  return { tick, lastTrade, receivedAt, liveOn, live, stats, graduated, lifecycle, view };
}

function CoinMarket({ snapshot, page, details, identity, chart, activity, poolKey, checkpoint, expected, creator }: Readonly<{
  creator: PoolFeeSetup | null;
  snapshot: View; page: CoinPage; details: LaunchPageDetails | null; identity: ReactNode; chart: ReactNode; activity: ReactNode; poolKey: string | null; checkpoint: number | null; expected: ExpectedDeployment | null;
}>) {
  const phone = usePhoneLayout();
  const { tick, lastTrade, receivedAt, liveOn, live, stats, graduated, lifecycle, view } =
    useMarketFigures(page, snapshot, poolKey, checkpoint, expected);
  const tradeId = tick?.showCue ? tick.trade.cursor : null;
  // The best known price at once; after the viewer's own trade, only one that includes it.
  const priceRead = useChartPriceRead(poolKey, null, page.launchId);
  const price = priceRead?.price != null ? priceRead : null;
  const units = priceUnits(view);
  const displayedFdv = useDisplayedFdv(view, price);
  const changeBps = useHomeDayChange(snapshot.identity.coinType, live.stats, units, price, live.joining);
  const touchAudio = useTouchAudioDevice();
  const context = coinTradeSource(view, poolKey, lastTrade, receivedAt);
  const recent = context && <ChartLastTrade placement="headline" playSound={touchAudio} showAge={chart != null} />;
  const returns = useCoinReturns(view.identity.coinType, changeBps, chart, stats, priceRead, units);
  return <ChartPriceLaunch value={{ poolKey, launchId: page.launchId }}><ChartTradeContext value={context}><ChartMarketCapSupply value={circulatingSupply(view)}>
    <div className={styles.market} {...indexedMarketTiming(page, graduated)}>
      {liveOn ? <LifecycleRefresh initial={snapshot.lifecycle} lifecycle={lifecycle} /> : null}
      <CoinMarketCards displayedFdv={displayedFdv} graduated={graduated} view={view} tick={tick} tradeId={tradeId} stats={stats} streamed={live.stats} chart={chart} returns={returns} activity={<>
          {activity}
          {phone && <>
            <CoinCreatorFees setup={creator} launchId={page.launchId} view={view} details={details} expected={expected} />
            <CoinChecks view={view} page={page} poolKey={poolKey} expected={expected} />
          </>}
        </>}
        identity={identity} metadata={<CoinHeaderMetadata expected={expected} page={page} view={view} details={details} />}
        price={<MarketPrice units={units} read={priceRead} tradeId={tradeId && price && !price.quiet ? price.cursor : null}
          showCurrency={!chart && view.identity.quoteType !== null} changeBps={chart ? null : changeBps} coinType={view.identity.coinType}
          activity={recent} />}
        foot={<span className={styles.byline}><CreatorByline page={page} />{view.identity.coinType ? <CoinTypeTag coinType={view.identity.coinType} /> : null}</span>} />
    </div>
  </ChartMarketCapSupply></ChartTradeContext></ChartPriceLaunch>;
}

// Resolve the public owner at launch. An X attribution or a SuiNS name
// cannot identify a Blast account for the Follow action.
function useLaunchAuthor(address: string | null, timestampMs: number | undefined) {
  const author = address && timestampMs != null ? { address, timestampMs } : null;
  const { data, isError } = useQuery({
    queryKey: ["coin-launch-author", author],
    enabled: !!author,
    queryFn: async ({ signal }) => {
      if (!author) return null;
      const profiles = await loadTraderProfiles([author], AbortSignal.any([signal, AbortSignal.timeout(15000)]));
      return profiles[traderProfileKey(author)]?.callsign ?? null;
    },
    staleTime: 60_000,
    retry: false,
  }, useAppQueryClient());
  return isError ? null : data;
}

function CoinActions({ links, callsign }: Readonly<{ links: LaunchPageDetails["links"]; callsign?: string | null }>) {
  if (!links.length && !callsign) return null;
  return <span className={styles.coinActions}>
    {links.map(({ label, url }) => <IconButtonLink className={styles.projectLink} key={label} aria-label={label} title={label} href={url} target="_blank" rel="noopener noreferrer" size="sm">
      {label === "X" ? <XLogo /> : label === "Telegram" ? <TelegramIcon /> : <GlobeIcon />}
    </IconButtonLink>)}
    {callsign && <PostFollow key={callsign} callsign={callsign} persistent />}
  </span>;
}

function CoinAddress({ coinType }: Readonly<{ coinType: string }>) {
  return <span className={styles.coinAddress}><CoinTypeTag inline coinType={coinType} /></span>;
}

function CoinHeaderMetadata({ page, view, details, expected }: Readonly<{
  page: CoinPage; view: View; details: LaunchPageDetails | null; expected: ExpectedDeployment | null;
}>) {
  const launcher = launchWallet(page);
  const callsign = useLaunchAuthor(launcher ?? coinCreatorAddress(page), view.curve?.launch.createdAtMs);
  // Only an account's first caps claim can establish the X recipient.
  const assigned = details?.creatorFeeAssignment?.handleAtAssignment;
  const claimant = assigned && view.coin?.creatorSource === "claim" && !view.fresh?.creatorRecipient ? view.coin.creator : null;
  const paid = useCreatorWithdrawal(page.launchId, expected, claimant);
  const separate = launcher && launcher !== claimant;
  const status = statusLabel(view.lifecycle, page.confirmed);
  return <>{status !== "Bonding" && <span className={styles.stage}>{status}</span>}
    <span className={styles.addresses}>
      <CreatorByline page={page} callsign={callsign} handle={paid && !separate ? assigned : undefined} />
      {view.identity.coinType && <CoinAddress coinType={view.identity.coinType} />}
      {paid && assigned && (separate || callsign) && <ButtonLink href={`https://x.com/${encodeURIComponent(assigned)}`}
        aria-label={`X fee recipient at launch @${assigned}`} title="Fee recipient at launch" prefetch={false}
        rel="noopener noreferrer" size="sm" target="_blank" variant="ghost"><XLogo />Fees @{assigned}</ButtonLink>}
    </span>
    <CoinActions links={details?.links ?? []} callsign={callsign} /></>;
}

function PoolMetadata({ coinType, createdAt, pending }: Readonly<{
  coinType: string; createdAt: number | null | undefined; pending: boolean;
}>) {
  return <>
    <span className={styles.addresses}><CoinAddress coinType={coinType} /></span>
    <span className={styles.headerExtra}>
      {createdAt != null && <span className={styles.createdDate}>Created <DateStamp at={createdAt} label="creation date" /></span>}
      {pending && createdAt == null && <span className={styles.createdDate} aria-hidden="true"><SkeletonText>Created 13 Aug ’25</SkeletonText></span>}
    </span>
  </>;
}

/** The chart comes first at every width, the price row as its head; without a chart the price row stands alone. */
function CoinMarketCards({ returns, displayedFdv, graduated, view, tick, tradeId, stats, streamed, identity, metadata, chart, activity, price, foot }: Readonly<{
  returns: CoinReturns; displayedFdv: string | null; graduated: boolean; view: View; tick: ReturnType<typeof useCoinTrade>["tick"]; tradeId: string | null; stats: LiveCoinStats | null;
  streamed: LiveCoinStats | null; identity: ReactNode; metadata: ReactNode; chart: ReactNode; activity: ReactNode; price: ReactNode; foot: ReactNode;
}>) {
  const phone = usePhoneLayout();
  const pressure = <>
    {phone && <CoinPositionSlot />}
    {chart && <CoinPressure view={view} streamed={streamed} compact={phone} />}
  </>;
  const overview = graduated
    ? <><GraduatedMarketOverview displayedFdv={displayedFdv} view={view} tick={tick} tradeId={tradeId} stats={stats} streamed={streamed} />{pressure}</>
    : view.curve && view.inputs ? <section className={styles.curveMetrics} aria-label="Launch progress">
        <div className={styles.marketStats}><ProgressFacts displayedFdv={displayedFdv} view={view} tradeId={tradeId} stats={stats} streamed={streamed} /></div>
        {pressure}
        <div className={styles.progressCard}><RaiseProgress view={view} tradeId={tradeId} /></div>
      </section> : pressure;
  if (!chart) return <>{price}{overview}{activity}</>;
  return <CoinTerminal identity={identity} metadata={metadata} price={price} foot={foot}
    returns={returns} chart={chart} overview={overview} activity={activity} />;
}

/** Give the plot and trade controls the same space regardless of the coin's data source. */
function CoinTerminal({ identity, metadata, price, foot, chart, returns, overview, activity }: Readonly<{
  identity: ReactNode; metadata: ReactNode; price: ReactNode; foot: ReactNode;
  chart: ReactNode; returns: CoinReturns; overview: ReactNode; activity: ReactNode;
}>) {
  const phone = usePhoneLayout();
  return <>
    <ChartCard head={<CoinChartHeader identity={identity} price={price} showCurrency={false} metadata={phone ? null : metadata} />} foot={foot}>
      <CoinPageRanges value={returns}>{chart}</CoinPageRanges>
      {overview}
    </ChartCard>
    {activity}
    {phone && <CoinMetadataRow metadata={metadata} />}
  </>;
}

function coinTradeSource(view: View, poolKey: string | null, trade: ReturnType<typeof useCoinTrade>["lastTrade"], receivedAt: number | null) {
  if (!poolKey || !view.identity.coinType) return null;
  return {
    poolKey, trade, receivedAt, decimals: view.quoteDecimals, symbol: view.identity.quoteSymbol,
    quoteType: view.identity.quoteType, placement: "headline" as const, tradeUsd: trade?.volumeUsd,
  };
}

/**
 * Home's read of this coin (one shared entry: every figure below reads the same request), and the streamed stats
 * once they are newer than it. A coin Home does not list keeps the stream's numbers alone.
 */
function useHomeCoin(coinType: string | null, streamed: LiveCoinStats | null) {
  const { data, isLoading, isError, isPlaceholderData, isStale } = useQuery({
    // "row" and not "market": the page's facts row needs the pool's liquidity (a live metric) and the
    // Checks panel needs the trader stats -- Top 10, the dev's share and whether the dev ever sold.
    // Both ride this one request, so the row and the panel cost the page no request of their own.
    ...coinsByIdsQuery(coinType ? [coinType] : [], "24h", undefined, "row"),
    refetchInterval: marketPoll(useLiveListening()),
  }, useAppQueryClient());
  const key = coinKey(coinType);
  const coin = data?.coins.find((item) => coinKey(item.coin_type) === key) ?? null;
  const stats = coin ? statsAfterRead(streamed, data?.as_of.checkpoint ?? null) : streamed;
  const pending = Boolean(coinType && (!data || isError || isPlaceholderData || isStale));
  return { coin, stats, isLoading, pending, asOf: coin ? data?.as_of.timestamp_ms ?? undefined : undefined };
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

// Use only the windows supplied by the existing row and its newer stream.
function poolReturns(coin: HomeCoin | null, stats: LiveCoinStats | null): CoinReturns {
  return {
    "1h": stats?.windows["1h"].changeBps ?? coin?.mobile_market?.change_1h_bps ?? undefined,
    "6h": stats?.windows["6h"].changeBps ?? undefined,
  };
}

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
function useHomeCoinMarket(coinType: string | null, streamed: LiveCoinStats | null, legacy?: LegacyMarketInput) {
  const source = useHomeCoin(coinType, streamed);
  const { coin, stats, isLoading, pending: sourcePending, asOf } = source;
  const discovery = legacy?.discovery;
  const pending = <span className={styles.loadingWait}><SkeletonText>0000</SkeletonText></span>;
  const fdvUsd = stats?.fdvUsd ?? coin?.fdv_usd ?? discovery?.fdvUsd;
  const fdvPending = coinType !== null && fdvUsd == null && (isLoading || discovery?.isLoading) ? pending : undefined;
  const volume = dayVolume(coin, stats);
  return {
    fdvPending,
    fdvTiming: homeFdvTiming(source, discovery),
    ...rowFigures(coin, stats),
    volume: volume ? <VolumeText volume={volume} /> : isLoading ? pending : undefined,
    /** The skeleton a figure that only this read can answer holds its place with until it lands. */
    figurePending: pending,
    hasVolumeSource: coin !== null || stats?.volumeUsd != null,
    holders: shownHolders(stats, coin?.holders),
    fdvUsd,
    supply: legacyChartSupply(source, legacy),
    returns: poolReturns(coin, stats),
    pending: sourcePending || fdvPending !== undefined,
    asOf,
    /** When the coin launched, where Home knows it. */
    launchedAt: useKeptLaunch(coinType, coin?.launched_ms),
    /** Home's first read of the coin is still on its way. */
    launchPending: coinType !== null && coin === null && isLoading,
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
function rowFigures(coin: HomeCoin | null, stats: LiveCoinStats | null) {
  return {
    /** The pool's depth, what the day's buyers were worth, and how much the biggest holders hold. */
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
 * The window's buying against its selling: dollars on each side, and the wallets behind them.
 *
 * The dollars are summed as numbers because they size a bar, not a trade. Every figure the bar
 * prints keeps the exact string the read sent.
 */
function windowPressure(activity: HomeCoin["activity"] | null) {
  if (!activity) return null;
  const side = (rows: ReadonlyArray<{ usd: string | null }>) => ({
    usd: rows.reduce((sum, row) => sum + (row.usd === null ? 0 : Number(row.usd)), 0),
    priced: rows.filter((row) => row.usd !== null).length,
    unpriced: rows.filter((row) => row.usd === null).length,
  });
  const bought = side(activity.bought);
  const sold = side(activity.sold);
  // A side that traded but cannot be priced is not a side that traded nothing. Counting its null
  // prices as zero printed "100% buying / 4 wallets selling 0%" over a window where four wallets
  // sold -- a false number on a figure people act on. With nothing to weigh it against, the split
  // is not a fact, so the bar is not drawn at all.
  const mute = (one: typeof bought) => one.unpriced > 0 && one.priced === 0;
  if (mute(bought) || mute(sold)) return null;
  if (bought.usd + sold.usd <= 0) return null;
  return {
    bought: bought.usd,
    sold: sold.usd,
    buyers: activity.buyers,
    sellers: activity.sellers,
    unpriced: bought.unpriced + sold.unpriced,
    // The window these figures are of, named from the read itself rather than from whatever range
    // the chart is showing. A trader reading "net +$4.1K" under a 1W chart will take it for the
    // week unless the line says otherwise, and the read answers one window, not the chart's.
    window: activity.window,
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
function marketFacts(
  market: ReturnType<typeof useHomeCoinMarket>,
  holders: number | null,
  pool: Readonly<{ exists: boolean; dayVolumeUsd: string | null }>,
  fdvUsd: string | null,
  holdersFirst = false,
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
  const waiting = market.launchPending ? market.figurePending : undefined;
  const liquidity = market.liquidityUsd === null ? (pool.exists ? waiting : null) : readableUsd(market.liquidityUsd);
  // The page's own read answers the day's volume, so the cell is never a skeleton when the page can
  // fill it: Home's figure when Home has one, the page's when it does not.
  const volume = market.volume ?? (pool.exists && !market.hasVolumeSource && pool.dayVolumeUsd !== null ? readableUsd(pool.dayVolumeUsd) : undefined);
  const buyers = { label: "Buyers", value: market.buyers === null ? waiting : market.buyers.toLocaleString("en-US") };
  const holderCount = { label: "Holders", value: holders === null ? null : holders.toLocaleString("en-US") };
  return [
    { label: "Liquidity", value: liquidity },
    // The read's own freshness, not the FDV's: this cell is the day's volume from that read.
    { label: "24h volume", value: volume, timing: market },
    ...(holdersFirst ? [holderCount, buyers] : [buyers, holderCount]),
    // "Top 10", not "Top": the cell says top what, and matches the Checks row drawn from the same
    // figure. `shareText` is the formatter the board and Checks use, so one share cannot read
    // "0.0%" in this row and "<0.1%" three inches away.
    { label: "Top 10", value: shareText(market.topShareBps) ?? waiting },
    // The board's five end above. FDV is a sixth because the board is a floor: it is the one figure
    // in this row the page's own read answers, so it is on the screen before Home's read lands,
    // and on a coin still filling its curve it is not the market cap said twice -- the cap counts
    // what circulates, FDV counts the supply still sitting on the curve as well.
    { label: "FDV", value: fdv, timing: market.fdvTiming },
  ];
}

/** What the page's own read can say about the coin's pool, for the cells Home has not answered yet. */
function poolFacts(view: View): Readonly<{ exists: boolean; dayVolumeUsd: string | null }> {
  return { exists: view.pool !== null && view.pool !== undefined, dayVolumeUsd: view.coin?.stats.day.volumeUsd ?? null };
}

/** The window's pressure, read from the row the facts above it already paid for. */
function CoinPressure({ view, streamed, compact }: Readonly<{ view: View; streamed: LiveCoinStats | null; compact?: boolean }>) {
  const market = useHomeCoinMarket(view.identity.coinType, streamed);
  if (compact && !market.pressure) return null;
  return <PressureBar pressure={market.pressure} />;
}

function GraduatedMarketOverview({ view, tick, tradeId, stats, streamed, displayedFdv }: Readonly<{
  displayedFdv: string | null;
  view: View; tick: ReturnType<typeof useCoinTrade>["tick"]; tradeId: string | null; stats: LiveCoinStats | null; streamed: LiveCoinStats | null;
}>) {
  // Without the venue's read (an outage) the page shows no market figures, the day's volume among them.
  const market = useHomeCoinMarket(view.pool ? view.identity.coinType : null, streamed);
  // Until the chart answers, prefer live statistics, then trades and the pool read.
  // Home's row is older than all three on a coin being traded, so it is the last resort, not the first.
  const fdv = displayedFdv ?? stats?.fdvUsd ?? (tick ? tick.trade.fdvUsd : view.pool?.fdvUsd) ?? market.fdvUsd ?? null;
  // Three figures fit above Trade on a phone. Keep holders next to volume and liquidity.
  const phone = usePhoneLayout();
  return <MarketOverview facts={marketFacts(market, shownHolders(stats, view.coin?.stats.holders), poolFacts(view), fdv, phone)}
    timing={market} tradeId={tradeId} />;
}

function coinPageMarket(page: CoinPage, view: View) {
  const graduated = view.lifecycle === "migrated";
  const poolKey = graduated ? venueRoute(page)?.poolKey ?? null : page.source.kind === "curve" ? page.source.poolKey : null;
  const provenance = (graduated ? page.venue : page.curve)?.provenance;
  const marketKey = [page.launchId, poolKey, provenance?.network, provenance?.deployment].join(":");
  const marketCatchingUp = venueMarketCatchingUp(page);
  const marketOffline = marketCatchingUp && coinMarketOffline(page);
  const showMarket = !marketOffline || view.coin !== null || view.pool !== null;
  return { graduated, poolKey, marketKey, marketCatchingUp, marketOffline, showMarket, showTheses: !showMarket || marketOffline, checkpoint: provenance?.checkpoint ?? null };
}

/**
 * The checks, built from the row the facts row already paid for and the frame it already receives.
 *
 * `traderHealthOf` and `coinStatsOf` are Home's own: the same share reads the same on both screens,
 * carries the same "old" marker when the feed is behind, and says the same sentence aloud.
 *
 * The frame's `health` block is laid over the read's figures rather than passed as a lane stat,
 * because `traderHealthOf` takes Home's `LiveStat` and a coin page's frame is not one. It matters
 * most for Top 10, which the facts row was already drawing live: for as long as only the row had
 * the frame, the row and the panel disagreed about the same share on the same screen, the row live
 * and the panel on a 60 s poll.
 *
 * It subscribes with `useLiveCoin` rather than `useConfirmedCoinStats` because that hook also
 * reports the page's listening flag, and that flag has one owner. It is a boolean, not a count: a
 * second reporter clears it when it unmounts while the first is still listening, and `marketPoll`
 * reads it to choose between a 60 s pace and a 15 s one. The subscription itself is free -- the hub
 * keeps one socket per tab, so this is a second callback on the header's connection, not a second
 * connection.
 *
 * Every share in the frame is measured against a live supply the bonding curve is part of
 * (`homeTraderStatsSchema` says so), so on a coin still filling the curve its own share sits in
 * every denominator. `curveBps` is what makes that readable and the frame is the only source for
 * it; it is decoded and not yet shown, which is a row for the next change, not a silent omission.
 */
function CoinChecks({ view, page, poolKey, expected }: Readonly<{
  view: View; page: CoinPage; poolKey: string | null; expected: ExpectedDeployment | null;
}>) {
  const live = useLiveCoin({
    coin: view.identity.coinType,
    pools: poolKey ? [poolKey] : [],
    expected,
    enabled: useLiveScreen() && expected !== null && page.confirmed,
  });
  /*
   * The frame is withheld against Home's read, not the page's -- the same expression the facts row
   * uses, because `useHomeCoin` is where that row withholds it too.
   *
   * Withholding it against the page's own checkpoint instead was a narrower bug than no frame at
   * all, and still a real one: with a frame at checkpoint 98 carrying a Top 10 of 1873, Home's read
   * at 95 saying 2130 and the page's read at 100, the row drew 18.7% from the frame while the panel
   * withheld it and drew 21.3% from the read -- the same share, two figures, one screen, until the
   * next frame or poll. And the reverse when the page's read is the older of the two.
   *
   * One expression is the fix: not "withhold it the same way" but "ask the same question", so the
   * two cannot be made to differ by a later change to either.
   */
  const { coin, stats } = useHomeCoin(view.identity.coinType, live.stats);
  const market = useHomeCoinMarket(view.identity.coinType, null);
  if (!coin) return null;
  const health = frameHealth(stats, traderHealthOf(undefined, "24h", undefined, false, coin));
  const liquidity = market.liquidityUsd === null ? undefined
    : { text: readableUsd(market.liquidityUsd), label: "Pool liquidity", usd: Number(market.liquidityUsd) };
  // No `pro_traders`: that count rides on Home's lane row, not on a coin read, so Pros draws nothing.
  return <ChecksPanel buyerCheck={<BuyerCheck coinType={coin.coin_type} />} stats={coinStatsOf({ pro_traders: undefined }, { window: "24h", health, liquidity })} />;
}


function CoinTradePlacement({ execution, checks, symbol }: Readonly<{ execution: ReactNode; checks?: ReactNode; symbol: string | null }>) {
  const phone = usePhoneLayout();
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  const docked = phone || stacked;
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<TradeSideRequest | null>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  // The portal stays mounted when its destination changes or the sheet closes.
  const placeExecution = useCallback((destination: HTMLElement | null) => {
    if (!destination) return;
    const panel = host ?? destination.ownerDocument.createElement("div");
    destination.append(panel);
    if (!host) setHost(panel);
  }, [host]);

  const action = (side: TradeSideRequest["side"]) => <KitButton aria-haspopup="dialog" onClick={event => {
    event.currentTarget.focus({ preventScroll: true });
    setRequest({ side });
    setOpen(true);
  }} size="lg" variant={side === "sell" ? "default" : "primary"}>
    {side === "buy" ? "Buy" : "Sell"}
  </KitButton>;
  return <>
    {docked && (
      <>
        <div className={styles.tradeDock} data-coin-trade-dock="">
          {action("buy")}{action("sell")}
        </div>
        <TradeSheet open={open} title={symbol ? `Trade $${symbol}` : "Trade"} onClose={() => setOpen(false)}>
          <div ref={placeExecution} data-coin-execution="" />
        </TradeSheet>
      </>
    )}
    {!phone && (
      <aside className={styles.aside} id="coin-trade" tabIndex={-1}>
        <div className={styles.pinZone}>
          {!docked && <section aria-label="Trade" data-coin-surface="" className={styles.card} ref={hydrated ? placeExecution : undefined}>
            {hydrated ? null : execution}
          </section>}
          <CoinPositionSlot />
          {checks}
        </div>
      </aside>
    )}
    {host ? createPortal(<CoinTradeVisibility value={!docked || open}>
      <CoinTradeRequest value={docked && open ? request : null}>{execution}</CoinTradeRequest>
    </CoinTradeVisibility>, host) : null}
  </>;
}

function LegacyMarketDetails({ market, decimals, symbol }: Readonly<{ market?: LegacyCoinMarket; decimals: number; symbol: string }>) {
  const { totalSupplyAtoms, feeRate } = market ?? {};
  const { description, links } = poolCoinMetadata(market?.description);
  const hasAbout = Boolean(description || links.length);
  if (!hasAbout && totalSupplyAtoms === undefined && feeRate === undefined) return null;
  return <div className={styles.details}>
    {hasAbout ? <Card title="About">
      {description ? <p className={styles.tagline}>{description}</p> : null}
      {links.length ? <AboutLinks links={links} /> : null}
    </Card> : null}
    <div className={styles.pair}>
      {totalSupplyAtoms !== undefined ? <Card title="Tokenomics">
        <dl className={styles.facts}><Fact label="Total supply">{formatAmountShort(BigInt(totalSupplyAtoms), decimals)} {symbol}</Fact></dl>
      </Card> : null}
      {feeRate !== undefined ? <Card title="Pool fees">
        <dl className={styles.facts}><Fact label="Pool trading fee">{feeRate / 10_000}%</Fact></dl>
      </Card> : null}
    </div>
  </div>;
}

/** A legacy coin's market read; it rests while the live screen's stream carries the coin's numbers. */
function useLegacyMarket(coinType: string, enabled: boolean, listening: boolean) {
  const { data, isLoading, isRefetchError, isStale } = useQuery({
    ...legacyCoinMarketQuery(),
    enabled,
    refetchInterval: listening ? false : (query) => pollInterval(60_000, query),
  }, useAppQueryClient());
  const market = data?.legacyMarket?.[coinType];
  const asOf = market?.fdvAsOfMs;
  const fdvTiming = { pending: isStale || asOf === undefined, asOf, maxAgeMs: PORTFOLIO_PRICE_MAX_AGE_MS };
  return { isLoading, market, fdvTiming, fdvUsd: isRefetchError ? undefined : data?.legacyFdvUsd?.[coinType] };
}

function useLegacyCoinActivity(coinType: string, poolKey: VenuePoolKey, poolKeys: readonly VenuePoolKey[], quote: PoolQuote, major: boolean) {
  const liveScreen = useLiveScreen();
  // Both pools of the Trades list (at most a stream's two), so neither waits on a poll while the other streams.
  const live = useLiveCoin({ coin: coinType, pools: poolKeys.length <= 2 && poolKeys.includes(poolKey) ? poolKeys : [poolKey], pool: poolKey, expected: null, enabled: liveScreen });
  useReportListening(live.live);
  const discovery = useLegacyMarket(coinType, !major, useLiveListening());
  const tape = useSharedCoinTape(coinType, poolKey, liveScreen);
  const trades = useIndexedPoolTradeView(poolKeys, poolKey, tape);
  const solid = useIndexedPoolSolid(coinType, poolKeys, quote, liveScreen && !tape.live);
  const cue = latestCoinTapeCue(tape, indexedHistoryCue(trades.historyHead, quote), solid);
  return { live, discovery, trades, cue };
}

export function LegacyCoinScreen({ coinType, name, symbol, logoUrl, chart, decimals, poolKey, poolKeys = [poolKey], quote = SUI_POOL_QUOTE, trade, legacy = true, major = false, verified = false, verifiedCommunity = false }: Readonly<{
  coinType: string; name: string; symbol: string; logoUrl: string; chart: ReactNode; decimals: number;
  poolKey: VenuePoolKey; poolKeys?: readonly VenuePoolKey[]; quote?: PoolQuote; trade: ReactNode; legacy?: boolean; major?: boolean; verified?: boolean; verifiedCommunity?: boolean;
}>) {
  const graduated = legacy && !major;
  const venue = major ? undefined : poolKey.split(":")[0];
  const quoteKey = quote.coinType === SUI_COIN_TYPE ? "sui" : quote.coinType === USDC_COIN_TYPE ? "usdc" : quote.coinType;
  const units = {
    coinType, symbol, iconUrl: logoUrl, memeDecimals: decimals,
    quoteType: quote.coinType, quoteSymbol: quote.symbol, quoteDecimals: quote.decimals,
    quoteMark: <QuoteMark coinType={quote.coinType} coinKey={quoteKey} symbol={quote.symbol} />,
  };
  const price = useChartPriceRead(poolKey);
  const { live, discovery, trades, cue } = useLegacyCoinActivity(coinType, poolKey, poolKeys, quote, major);
  // Home lists every tracked pool coin, so its read gives the first volume, holders and FDV before a stats frame.
  const homeMarket = useHomeCoinMarket(major ? null : coinType, live.stats, { discovery, decimals });
  const metadata = <PoolMetadata coinType={coinType} createdAt={homeMarket.launchedAt} pending={homeMarket.launchPending} />;
  const mark = verified || verifiedCommunity ? <CoinVerifiedMark community={verifiedCommunity} /> : null;
  return <div className={styles.page} data-legacy-coin="" data-coin-page="" data-timed-page="coin">
    <PageBack header />
    <CoinPageWallet />
    <div className={styles.layout} data-no-trade={trade == null || undefined}>
      <WalletTradesProvider key={coinType} deployer={null}>
        <CoinPriceCurrencyProvider quoteType={quote.coinType} quoteSymbol={quote.symbol}>
          <div className={styles.market}>
            <ChartMarketCapSupply value={homeMarket.supply}>
              <PoolTerminal venue={venue} streamed={live.stats} streamJoining={live.joining}
                identity={<CoinIdentityHeader coin={{ key: coinType, coinType, iconUrl: logoUrl, round: major }} name={name} symbol={symbol} status={graduated ? "Graduated" : ""} graduated={graduated} mark={mark} compact metadataInChart />}
                price={{ coinType: major ? null : coinType, units, read: price, tradeId: price?.price != null && !price.quiet ? price.cursor : null,
                  showCurrency: false, activity: <TradeHeadline activity={cue} /> }}
                metadata={metadata} returns={homeMarket.returns}
                foot={<span className={styles.byline}><CoinTypeTag coinType={coinType} /></span>}
                chart={<SectionBoundary subject="chart">
                  <ChartCoin.Provider value={coinType}>{chart}</ChartCoin.Provider>
                </SectionBoundary>}
                overview={<MarketOverview fdv={major ? null : homeMarket.fdvUsd} fdvFigure={homeMarket.fdvPending} fdvTiming={homeMarket.fdvTiming} holders={homeMarket.holders}
                  volumeFigure={homeMarket.volume} timing={homeMarket} venue={venue} />}
                activity={<CoinTradingActivity coin holders={null} defaultTab="trades"
                  trades={<IndexedPoolTrades key={poolKeys.join()} trades={trades} units={units} />}
                  holderSummary={open => <CoinVesting coinType={coinType} open={open} />}
                  vestings={<CoinVesting coinType={coinType} />}
                />}
              />
            </ChartMarketCapSupply>
          </div>
        </CoinPriceCurrencyProvider>
      </WalletTradesProvider>
      {trade == null ? null : <CoinTradePlacement execution={<SectionBoundary subject="execution">{trade}</SectionBoundary>} symbol={symbol} />}
      <LegacyMarketDetails market={discovery.market} decimals={decimals} symbol={symbol} />
    </div>
  </div>;
}

function CoinCreatorFees({ launchId, view, details, expected, setup }: Readonly<{
  setup: PoolFeeSetup | null;
  launchId: string; view: View; details: LaunchPageDetails | null; expected: ExpectedDeployment | null;
}>) {
  const { fresh, identity, memeDecimals, quoteDecimals } = view;
  if (!fresh && !view.curve) return null;
  return (
    <CreatorFees
      launch={{ launchId, name: identity.name ?? identity.symbol }}
      recipientPending={fresh?.creatorRecipient != null}
      capId={fresh?.curveFeeCapId ?? null}
      metadataCapId={fresh?.creatorMetadataCapId}
      setup={setup}
      expected={expected}
      units={{ ...identity, iconUrl: identity.iconUrl || details?.iconUrl, memeDecimals, quoteDecimals }}
    />
  );
}

/**
 * A launch's permanent page, preserving chart, execution and migration contracts. `expected`: the
 * deployment the chart streams for (null without a stream), so the live screen joins the same stream.
 */
/**
 * The tape beside the chart: Holders, Trades, Theses.
 *
 * Its own component because the screen was over the complexity the react-doctor gate allows once it
 * had to choose a default tab as well as place everything else, and a card that is already three
 * named panels and three rules about them is the obvious thing to lift out.
 */
function TradingActivity({ page, coinType, slots, slot, anchored, visit }: Readonly<{
  visit: ListVisit<ActivityTab>;
  coinType: string | null;
  page: CoinPage;
  slots: TerminalSlots;
  slot: (name: keyof TerminalSlots) => ReactNode;
  anchored: boolean;
}>) {
  return <CoinTradingActivity coin key={page.launchId + ":" + anchored} visit={visit} visitKey={anchored ? null : "coin-activity:" + page.launchId}
    holders={slot("holders")}
    holderSummary={coinType ? (open, holders) => <CoinVesting coinType={coinType} open={open}>{holders}</CoinVesting> : undefined}
    vestings={coinType ? <CoinVesting coinType={coinType} /> : null}
    top={coinType ? <CoinTopTraders coinType={coinType} /> : null}
    trades={slots.activity}
    /*
     * Theses is the tape's third tab, not a disclosure at the foot of the page: down there nobody
     * scrolled to it (Jose, 2026-12-11). What holders say about the coin belongs beside who holds
     * it and what they traded.
     */
    posts={slot("theses")}
    /*
     * Holders leads, unless the reader followed a link to one trade. `?activity=` puts that trade
     * at the top of the Trades list and scrolls it into view -- and used to do both inside a hidden
     * panel, so the link landed on Holders and the trade it named was nowhere on screen. A
     * permalink opens where the thing it names is.
     */
    defaultTab={anchored ? "trades" : "holders"}
    />;
}

export function BondingCoinScreen({ page, details, creator = null, verified = false, slots, expected = null, activityAnchored = false }: Readonly<{
  page: CoinPage; details: LaunchPageDetails | null; verified?: boolean; slots: TerminalSlots; expected?: ExpectedDeployment | null;
  creator?: PoolFeeSetup | null;
  /** `?activity=<position>` names a trade: the reader followed a link to it, so open where it is. */
  activityAnchored?: boolean;
}>) {
  const view = coinView(page);
  const visit = useListVisit<ActivityTab>();
  const { graduated, poolKey, marketKey, marketCatchingUp, marketOffline, showMarket, showTheses, checkpoint } = coinPageMarket(page, view);
  const fees = <CoinCreatorFees setup={creator} launchId={page.launchId} view={view} details={details} expected={expected} />;
  const slot = (name: keyof TerminalSlots) => <SectionBoundary subject={name} key={`${page.launchId}:${name}`}>{slots[name]}</SectionBoundary>;
  const charted = showMarket && !marketOffline && slots.chart != null;
  return <div className={styles.page} data-bonding-coin="" data-coin-page="" data-timed-page="coin" data-timing-state={marketOffline ? "pending" : undefined}>
    <CoinPageHeader page={page} view={view} details={details} verified={verified} marketCatchingUp={marketCatchingUp} compact={charted} />
    <BondPreview key={page.launchId}>
    <WalletTradesProvider key={page.launchId} deployer={view.coin?.launcher ?? null}>
    <CoinPositionProvider>
      <div className={styles.layout} data-graduated={graduated || undefined} data-market-offline={marketOffline || undefined} data-no-market={!showMarket || undefined}>
        {showMarket ? (
          <CoinPriceCurrencyProvider key={page.launchId} quoteType={view.identity.quoteType} quoteSymbol={view.identity.quoteSymbol}>
            <CoinMarket key={marketKey} creator={creator} snapshot={view} page={page} details={details} poolKey={poolKey} checkpoint={checkpoint} expected={expected}
              identity={<Identity page={page} view={view} details={details} verified={verified} compact />}
              chart={charted ? slot("chart") : null}
              activity={marketOffline ? null : <TradingActivity visit={visit} page={page} coinType={view.identity.coinType} slots={slots} slot={slot} anchored={activityAnchored} />}
            />
          </CoinPriceCurrencyProvider>
        ) : null}
        <CoinTradePlacement execution={slot("execution")} symbol={view.identity.symbol}
          checks={<>
            <CoinChecks view={view} page={page} poolKey={poolKey} expected={expected} />
            {showMarket && fees}
          </>} />
        <div className={styles.details} id="coin-details" tabIndex={-1}>
          <CoinDetails expected={expected} key={page.launchId} launchId={page.launchId} poolFees={creator} view={view} graduated={graduated} details={details} />
          {showTheses && <Disclosure title="Theses">{slot("theses")}</Disclosure>}
          {!showMarket && fees}
        </div>
      </div>
    </CoinPositionProvider>
    </WalletTradesProvider>
    </BondPreview>
  </div>;
}

/** Scoped to the launch, including the portal that hosts the ticket. The bar checks the preview against the live reserve before the ticket can show it. */
function BondPreview({ children }: Readonly<{ children: ReactNode }>) {
  const { Publish, Confirm, Preview, Validated } = bondPreviewContexts;
  const { value, setValue, checked, setChecked } = useBondPreviewState();
  return <Publish value={setValue}><Confirm value={setChecked}>
    <Preview value={value}><Validated value={checked === value ? checked : null}>{children}</Validated></Preview>
  </Confirm></Publish>;
}

function CoinVesting({ coinType, open, children }: Readonly<{ coinType: string; open?: () => void; children?: ReactNode }>) {
  const read = useDirectory(coinType);
  const rows = read.data?.pages.flatMap(page => page.schedules) ?? [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, open ? "amounts" : "list");
  const active = useActiveWallet(!open);
  const figures = { rows, now, partial: !!read.hasNextPage, aggregate: read.data?.pages[0]?.aggregate };
  if (open) return <VestedWallets.Provider value={lockedRecipients(read.isError ? [] : rows, now)}>
    {!read.isError && <CoinVestingSummary {...figures} open={open} />}
    {children}
  </VestedWallets.Provider>;
  if (read.isError && !read.isFetchNextPageError) return <EmptyState title="Vestings unavailable" action={<KitButton onClick={() => void read.refetch()}>Retry</KitButton>} />;
  if (read.isPending) return <PendingPanel label="Loading vestings" />;
  if (!rows.length) return <EmptyState title="No Blast vestings" />;
  return <>
    <CoinSchedules {...figures} wallet={active.isError ? null : active.wallet?.address ?? null} />
    {read.hasNextPage && <KitButton size="lg" loading={read.isFetchingNextPage} loadingLabel="Loading schedules" onClick={() => void read.fetchNextPage()}>
      {read.isFetchNextPageError ? "Retry loading more" : "Load more"}
    </KitButton>}
  </>;
}
