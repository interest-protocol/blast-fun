"use client";

import { TradeInspection } from "#web/components/launchpad/activity/TradeInspection.tsx";
import clsx from "clsx";
import { SkeletonBox, SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { RecentCoins } from "#web/components/social/recent-coins/RecentCoins.tsx";

import { CoinPromoteLink, LiveCoinName, LiveCoinPromotions } from "#web/components/social/promotions/LiveCoinPromotions.tsx";
import type { PromotedCoin } from "#web/components/social/promotions/promoted-coin.ts";
import { useBoughtName } from "#web/components/social/coin-names/use-coin-name.ts";
import { CoinLink } from "#web/components/blast-ui/blocks/coin/coin-link-context.ts";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { WaitingFigure } from "#web/components/blast-ui/blocks/coin/WaitingFigure.tsx";
import { PoolFeeSkeleton } from "#web/components/blast-ui/blocks/coin/PoolFeeSkeleton.tsx";
import { CoinActions, CoinProjectLinks, type CoinHeaderMeta } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { CoinHeaderChips } from "#web/components/blast-ui/blocks/coin/CoinHeaderChips.tsx";
import { CoinFlow } from "#web/components/blast-ui/blocks/coin/CoinFlow.tsx";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";

import { claimCue, detailCoins, playCoinCue } from "#web/components/blast-ui/coin-motion.ts";
import { WalletTradesProvider } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinMarks, countsHolders, suiPoolQuote, type CoinMarks, type PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { checkStatsOf, holderReadOf, newestHolders, type CheckDev, type CheckSource } from "./coin-checks.ts";
import { useCheckLinks, useCheckVerdict } from "./use-coin-checks.ts";
import { CheckVerdict } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { changeBps as changeSince } from "@blast/core/modules/social/prices/change.ts";
import { fdvInQuote } from "@blast/core/modules/social/prices/valuation.ts";
import { atLeastPow10, exactAtoms, exactDecimal, exactText, multiplyExact, shortFloorExact } from "@blast/core/web/exact-amount.ts";
import { coinAtPrice } from "#web/components/social/coin-home/live-market.ts";
import { dayOpenServes, useServingClock } from "#web/components/social/prices/day-open.ts";
import { CurveSplitVisit } from "./CurveSplit.tsx";
import { RecipientAddress } from "./RecipientAddress.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { AllocationDonut } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { CoinAge } from "#web/components/blast-ui/blocks/coin/CoinAge.tsx";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";
import { atomsGrouped, NO_VALUE, shortAddress as shortId } from "@blast/core/web/format.ts";
import { MEME_TOTAL_SUPPLY_WHOLE_TOKENS } from "@interest-protocol/blast-sdk/launchpad";
import { useQuery } from "@tanstack/react-query";
import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { indexedHistoryCue, useIndexedPoolSolid } from "#web/components/social/coins/use-indexed-pool-solid.ts";
import { latestCoinTapeCue, useSharedCoinTape } from "#web/components/social/coins/use-shared-coin-tape.ts";
import { IndexedPoolTrades, useIndexedPoolTradeView } from "#web/components/social/coins/IndexedPoolTrades.tsx";

import { movePeriod, shortPeriod } from "#web/lib/home-window.ts";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useCoinTabTitle } from "#web/modules/launchpad-coin/use-coin-tab-title.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { CoinPriceCurrencyProvider, useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { CoinDetailTabs } from "#web/components/blast-ui/blocks/coin/CoinDetailTabs.tsx";
import { FollowCoin } from "#web/components/social/watchlist/FollowCoin.tsx";
import { PostFollow } from "#web/components/social/post/PostFollow.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { CreatorProfileLink } from "#web/components/social/CreatorProfileLink.tsx";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { coinShareModel } from "./coin-share.ts";
import { PoolCoinActions } from "./PoolCoinActions.tsx";
import { ServiceStatus } from "#web/components/blast-ui/ServiceStatus.tsx";
import { coinLink, launchLink } from "#web/lib/coin-link.ts";
import { curveRisk, START_AMOUNT_NOTE } from "./curve-risk.ts";
import { coinRiskModel, judgedChecks, type CheckStats } from "./coin-risk.ts";
import type { CoinRiskModel } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { bondPreviewContexts, useBondPreview, useBondPreviewState } from "#web/components/launchpad/trade/BondPreview.tsx";
import { SectionBoundary } from "#web/components/launchpad/primitives/SectionBoundary.tsx";
import type { TerminalSlots } from "#web/components/launchpad/LaunchpadTerminal.tsx";
import type { CoinScreenSlots } from "#web/components/launchpad/coin/CoinSlots.tsx";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import { compactFigure, readableUsd } from "#web/lib/market-format.ts";
import { allocationRows, coinIdentity, coinMarketOffline, feeRouteLabel, pageLifecycle, sectionData, venueMarketCatchingUp, venueRoute } from "#web/components/launchpad/coin/coin-view.ts";
import { coinCreatorAddress, witnessVenue, type CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import type { LaunchPageDetails } from "@blast/core/modules/launchpad-coin/transfer.ts";
import type { LegacyCoinMarket } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { BurnIcon, TelegramIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { useCurveRecovery } from "./use-curve-recovery.ts";
import { useCoinTrade } from "./use-coin-trade.ts";
import { CoinPositionProvider, CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { HolderLine } from "./HolderLine.tsx";
import { useCoinOrdersLink } from "#web/components/launchpad/trade/orders/coin-orders.tsx";
import type { PoolFeeSetup } from "./CoinPoolFeeSplit.tsx";
import { useCreatorWithdrawal } from "./creator-rewards.ts";
import { useDevProfile } from "./use-dev-profile.ts";
import { CoinFeeTotals, CreatorFees } from "./CreatorFees.tsx";
import { useTradedSince } from "#web/components/launchpad/trade-figures.ts";
import { ChartPriceLaunch, openingCurvePrice, priceCoversHeader, priceInView, useChartPriceRead, useOwnTradeCheckpoint, type ChartPriceRead, type ChartPriceUpdate, type KnownChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { ChartLastTrade } from "#web/components/launchpad/chart/ChartLastTrade.tsx";
import { CoinSounds } from "#web/components/launchpad/chart/CoinSounds.tsx";
import { ChartMarketCapSupply, useMarketCapLeads, useMarketCapRate, type MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { GraduationLevel, graduationPrice, type Graduation } from "#web/components/charts/kline/key-levels.ts";
import { CoinHeaderFactRow } from "./coin-header-facts.tsx";
import { priceDirection, shortChange } from "#web/components/blast-ui/blocks/coin/price-change.ts";
import { ChartTradeContext, type CoinTradeCue } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { BondSummary } from "#web/components/blast-ui/blocks/coin/BondSummary.tsx";
import { SellBurnTag } from "#web/components/blast-ui/blocks/coin/SellBurnTag.tsx";
import { burnFigures, burnTotal, sellBurn, supplyShare, type BurnFigures } from "#web/components/launchpad/coin/sell-burn.ts";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { legacyCoinMarketQuery } from "./bonding-client.ts";
import { useLiveListening, useLiveScreen, useReportListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import type { HolderRead } from "#web/components/launchpad/coin/frame-evidence.ts";
import { usePriceDelay } from "#web/components/launchpad/coin/price-delay.ts";
import { statsAfterRead, streamedMove, useLiveCoin, type LiveCoin, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { dayVolume, type MarketVolume } from "#web/components/social/coin-home/home-model.ts";
import { VolumeText } from "#web/components/social/coin-home/VolumeText.tsx";
import { marketClock } from "#web/components/social/coin-home/market-batch.ts";
import { coinPageQuery } from "#web/components/social/coin-home/home-client.ts";
import { useCurrentDexDay } from "#web/components/social/coin-home/use-current-dex-day.ts";
import { frameLeadsMove, lastDexCount, marketValuesAt, marketValuesCheckpoint, valuesPageCheckpoint } from "#web/components/social/coin-home/market-refresh.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { answeredAt, statsRetrying, traderStatsPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { CoinOpenedAtProvider, useCoinOpenedAt } from "#web/components/presale-pages/coin-opened-at.tsx";
import { frameMeasuredWith } from "#web/components/social/prices/day-move.ts";
import { liveUsdPrice, TILE_OPENS_MS, useCoinReturns } from "#web/components/social/prices/use-coin-returns.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { CoinVesting } from "./PoolVestingPanel.tsx";
import { usePoolActivity } from "./PoolActivity.tsx";
import { CoinTopTraders } from "./CoinTopTraders.tsx";
import { useListVisit, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import { CoinTradePlacement, CoinTerminal } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { coinMarketFacts, rowFacts } from "./coin-market-facts.ts";
import { quietDay, useCoinFlow, useListedFlowPlace, type QuietDay } from "./coin-flow.ts";
import { useCoinLinks } from "./coin-linked-holders.ts";
import { bundleFact, linkedCheckState, withFewHolders, type LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { ChecksLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import { ABSENT, type ActivityTab, ChecksPanel, CoinCover, CoinTradingActivity, Fact, MarketOverview, type MarketFact } from "./CoinPageParts.tsx";
import { CoinCapFigure, CoinIdentityHeader, CoinPriceFigure, MarketPriceRow, useLastPrice, type CapFigure, type PriceMoveLabel } from "./CoinHeaderParts.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { ChartCoin, OwnTradeHistory, type CoinReturns } from "#web/components/charts/kline/chart-coin.ts";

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
  // The curve's "left of" line is read at a glance: from 10,000 up it rounds down exactly to a short form (1.88M, never
  // 1.89M) and the full amount stays one hover away. Below that the whole figure ("1,500 SUI") is already short.
  const bondAmount = (value: bigint) => {
    const exact = exactAtoms(value, quoteDecimals);
    return exact && atLeastPow10(exact, 4) && quoteDecimals !== null
      ? <span className={styles.amount} title={atomsGrouped(value, quoteDecimals)}>{shortFloorExact(exact)}{quoteMark}</span>
      : amount(value);
  };
  /** The same figure as words, for the chart's graduation line: "1,420 SUI". */
  const bondText = (value: bigint) => {
    const exact = exactAtoms(value, quoteDecimals);
    if (!exact || quoteDecimals === null) return null;
    return `${atLeastPow10(exact, 4) ? shortFloorExact(exact) : formatAmountShort(value, quoteDecimals)} ${identity.quoteSymbol}`;
  };
  const progress = tick?.progress ?? (curve?.progressBps == null ? null : Math.min(100, Math.max(0, Number(curve.progressBps) / 100)));
  const counted = page.coin.provenance;
  const holders: HolderRead = { holders: coin?.stats.holders ?? null, checkpoint: counted?.checkpoint, atMs: counted?.timestampMs };
  return { identity, curve, coin, holders, quiet: quietDay(page.coin), fresh, quoteMark, amount, bondAmount, bondText, lifecycle, venue, inputs, economics, progress, pool, memeDecimals, quoteDecimals };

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

function devWallet(page: CoinPage) {
  return page.coin.state === "available" || page.coin.state === "stale" ? page.coin.data.dev ?? null : null;
}

function launchWallet(page: CoinPage) {
  return page.coin.state === "available" || page.coin.state === "stale" ? page.coin.data.launcher ?? null : null;
}

/** The dev by their profile now; without a dev, the launcher by their profile at the launch. */
function useMakerProfile(page: CoinPage, view: View) {
  const dev = devWallet(page);
  return useDevProfile(dev ?? launchWallet(page), dev ? "now" : view.curve?.launch.createdAtMs ?? null);
}

function CreatorByline({ page, view, handle }: Readonly<{ page: CoinPage; view: View; handle?: string }>) {
  const dev = devWallet(page);
  const creator = coinCreatorAddress(page);
  const wallet = dev ?? launchWallet(page);
  const author = useMakerProfile(page, view);
  if (!wallet) return null;
  const name = author ? `@${author.callsign}` : handle ? `@${handle}` : (wallet === creator && page.creatorName) || shortId(wallet);
  return <span className={clsx(styles.creator, styles.lateProfile, !author && styles.pictureRoom)}>
    <CopyAddress inline fullValueTip value={wallet} label={dev ? "Dev" : "Launcher"} copyLabel={dev ? "Copy dev wallet address" : "Copy launcher wallet address"} name={name} />
    {author && <CreatorProfileLink person={{ callsign: author.callsign, avatar_url: author.avatarUrl }} />}
  </span>;
}

function Identity({ page, view, details, marks, compact }: Readonly<{ page: CoinPage; view: View; details: LaunchPageDetails | null; marks: CoinMarks; compact: boolean }>) {
  const { identity, lifecycle } = view;
  return <CoinIdentityHeader
    coin={{ key: identity.coinType ?? page.launchId, coinType: identity.coinType ?? undefined, iconUrl: identity.iconUrl || details?.iconUrl || null, round: false }}
    name={identity.name ?? identity.symbol}
    symbol={identity.symbol}
    status={compact ? "" : statusLabel(lifecycle, page.confirmed)}
    graduated={lifecycle === "migrated"}
    mark={<><CoinIdentityMarks coinName={identity.name ?? identity.symbol} verified={marks.verified} community={marks.verifiedCommunity} postQuantum={details?.postQuantum ?? marks.postQuantum} /><CoinSellBurnTag view={view} /></>}
    compact={compact}
    metadataInChart={compact}
    trailing={<><LaunchName page={page} view={view} details={details} /><LaunchPromoteLink page={page} view={view} details={details} /></>}
    actions={!compact && identity.coinType && <FollowCoin coinType={identity.coinType} symbol={identity.symbol} quoteType={identity.quoteType} />}
  >
    <CreatorByline page={page} view={view} />
  </CoinIdentityHeader>;
}

type LaunchHeaderProps = Readonly<{ page: CoinPage; view: View; details: LaunchPageDetails | null }>;

/** What the Promote card sells for this launch. Home keys a curve or graduated coin by its coin type (a presale by its id, on its own page). */
function promotedLaunch({ page, view: { identity }, details }: LaunchHeaderProps): PromotedCoin | null {
  const { coinType, symbol, iconUrl, quoteType, quoteSymbol } = identity;
  if (!page.confirmed || !coinType) return null;
  return { key: coinType, symbol, coinType, iconUrl: iconUrl || details?.iconUrl || null, quoteType, quoteSymbol };
}

function LaunchPromoteLink(props: LaunchHeaderProps) {
  const coin = promotedLaunch(props);
  return coin && <CoinPromoteLink coin={coin} />;
}

/** Before the dev in the header's address row, whose name and picture arrive late. */
function LaunchName(props: LaunchHeaderProps) {
  const coin = promotedLaunch(props);
  return coin && <LiveCoinName coin={coin} />;
}

function LaunchPromotions(props: LaunchHeaderProps) {
  const coin = promotedLaunch(props);
  return coin && <LiveCoinPromotions coin={coin} />;
}

/** The sell burn beside the ticker while sells still burn: until graduation. */
function CoinSellBurnTag({ view }: Readonly<{ view: View }>) {
  const burn = sellBurn(view.fresh);
  if (!burn?.active) return null;
  const pending = view.inputs?.pendingBurnTotal ?? view.fresh?.pendingBurn ?? null;
  const burned = pending === null || view.memeDecimals === null ? null : compactTradeValue({ n: pending, scale: view.memeDecimals }, view.identity.symbol);
  return <SellBurnTag rate={burn.rate} symbol={view.identity.symbol} burned={burned} />;
}

function QuoteMark({ coinType, coinKey, symbol }: Readonly<{ coinType: string; coinKey: string; symbol: string }>) {
  return <><CoinMark coin={{ key: coinKey, coinType, round: true, iconUrl: null, symbol }} size={18} /><span>{symbol}</span></>;
}

type PriceUnits = Readonly<{ coinType: string | null; symbol: string; memeDecimals: number; quoteDecimals: number; quoteSymbol: string; quoteMark: ReactNode }>;

function priceUnits(view: View): PriceUnits | null {
  const { memeDecimals, quoteDecimals, quoteMark, identity } = view;
  return memeDecimals === null || quoteDecimals === null ? null : {
    coinType: identity.coinType, symbol: identity.symbol, memeDecimals, quoteDecimals, quoteSymbol: identity.quoteSymbol, quoteMark,
  };
}

function PriceValue({ units, price: rawPrice, tradeId }: Readonly<{ units: PriceUnits; price: string; tradeId: string | null }>) {
  const { memeDecimals, quoteDecimals, quoteMark, quoteSymbol } = units;
  const currency = useCoinPriceCurrency();
  const prices = poolPrices(memeDecimals, quoteDecimals, currency?.quoteUsd);
  if (currency?.pending) return NO_VALUE;
  return <CoinPriceFigure price={prices.price(rawPrice)} tradeId={tradeId} quoteSymbol={prices.usd ? undefined : quoteSymbol} quoteMark={quoteMark} />;
}

/** No price yet: still on its way (undefined, a skeleton), or a read that ended without one. */
const missingPrice = (pending: boolean) => pending ? undefined : NO_VALUE;

/** The coin's supply in circulation (Home's curve supply), or null when the page has none. */
function circulatingSupply(view: View): MarketCapSupply | null {
  const atoms = view.economics?.supply;
  return !atoms || view.memeDecimals === null ? null : { atoms, decimals: view.memeDecimals };
}

/**
 * The 24h price change, from the coin's live stats: undefined while it is still read, null when there is none.
 * `period` is what it covers: less than the day for an older coin we began to record today.
 */
function dayPriceChange(changeBps: number | null | undefined, period: string): PriceMoveLabel | null | undefined {
  if (changeBps == null) return changeBps;
  // A narrow phone drops "24h", which the 1D tile names too. No tile names a shorter time.
  return { value: <>{shortChange(changeBps)} <span data-short-period={period === "24h" ? undefined : ""}>{period}<span className="sr"> price</span></span></>, direction: priceDirection(changeBps) };
}

/**
 * The market cap leads once the page has a supply and a rate, and as a skeleton while that rate is read; the
 * price stays beside it in the chosen currency. The header reserves a dash for a missing cap.
 */
function useCapFigure(units: PriceUnits | null, price: string | null | undefined, last: string | null, tradeId: string | null, pending: boolean): Readonly<{ cap: CapFigure | null | undefined; capUsd: string | null }> {
  const capRate = useMarketCapRate();
  const leads = useMarketCapLeads();
  const supply = useContext(ChartMarketCapSupply);
  if (!leads || !units) return { cap: capRate === undefined ? undefined : null, capUsd: null };
  if (capRate == null) return { cap: { figure: price == null ? missingPrice(pending) : undefined, reserve: null }, capUsd: null };
  const caps = poolPrices(units.memeDecimals, units.quoteDecimals, capRate);
  const circulating = supply && compactFigure(supply.atoms.toString(), supply.decimals);
  const scope = units.coinType === SUI_COIN_TYPE
    ? "Sui reports its circulating supply monthly."
    : "This excludes burned coins, coins sent to 0x0 and coins the curve can never sell. FDV prices every coin minted, so it can read higher.";
  return {
    cap: {
      // Rivals often lead with FDV, so the same coin can read higher there; say which supply this figure counts.
      explain: circulating ? `Price × ${circulating} coins in circulation. ${scope}` : undefined,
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
  return <MarketPriceRow coinHeader delayed={delayed} price={price != null && units && !currency?.pending ? <PriceValue units={units} price={price} tradeId={tradeId} /> : missingPrice(waiting)}
    reserve={price == null && last != null && units ? <PriceValue units={units} price={last} tradeId={null} /> : null}
    timing={{ pending, asOf, maxAgeMs: WORKLOAD_ROUTES.market.maxLagMs }}
    cap={cap} change={dayPriceChange(changeBps, dayPeriod)} facts={facts} holder={<>
      <HolderLine coinType={coinType} capUsd={capUsd} units={units} />
      <CoinOrdersLink coinType={coinType} poolKey={read?.price != null ? read.poolKey : null} quoteType={quoteType} capUsd={capUsd} units={units} currency={currency} price={price} behind={read?.price != null && read.behindFence} />
    </>}
    activity={activity} showCurrency={showCurrency} />;
}

/** The pool headline and the daily shortcut use the same repriced Home row. */
function PoolTerminal({ price, venue, streamed, streamJoining, launchedMs, hour, ...panel }: Readonly<{
  venue?: string; launchedMs: number | null; hour: number | null | undefined;
  price: Parameters<typeof MarketPrice>[0] & { coinType: string | null };
  streamed: LiveCoinStats | null; streamJoining: boolean;
}> & Omit<Parameters<typeof CoinTerminal>[0], "price" | "returns" | "flow" | "flowUnderChart">) {
  const read = price.read?.price != null ? price.read : null;
  const { changeBps, dayPeriod, day, lastDay } = useHeaderMove(price.coinType, streamed, price.units, read, streamJoining);
  const live = liveUsdPrice(price.units, useCoinPriceCurrency(), price.read);
  const home = useHomeCoin(price.coinType, streamed);
  const current = homeServes(home.coin, home.readAt, useServingClock(home.coin !== null))();
  const flow = useListedFlow(home, { quote: price.units?.coinType ? price.units.quoteSymbol : null, streamed, joining: streamJoining });
  const returns = useCoinReturns({ coinType: price.units?.coinType ?? price.coinType, decimals: price.units?.memeDecimals, day, lastDay, hour: current ? hour : null, stats: streamed, live, launchedMs });
  return <CoinTerminal {...panel} price={<>
      {venue && !read && <span className={styles.emptyVenue}><DexIdentity venue={venue} size={18} /></span>}
      <MarketPrice {...price} changeBps={price.coinType === null ? returns["24h"] : changeBps} dayPeriod={dayPeriod} />
    </>}
    {...flow} returns={returns} />;
}

/** Liquidity, the day's volume, holders and the all-time high, under the cap on a desktop coin page, from reads the page already makes. */
function CoinHeaderFacts({ view, streamed, graduated, price, tradeId }: Readonly<{
  view: View; streamed: LiveCoinStats | null; graduated: boolean;
  price: string | null | undefined; tradeId: string | null;
}>) {
  const coinType = view.identity.coinType;
  const market = useHomeCoinMarket(graduated && !view.pool ? null : coinType, streamed);
  const holders = useHoldersCell(view, streamed);
  const facts = marketFacts(market, holders, poolFacts(view), null);
  return <CoinHeaderFactRow facts={facts} coinType={coinType} price={price} high={market.recordedHigh} tradeId={tradeId} />;
}

/** The one holder count this page shows and grades: the newest of the live frame, Home's read and the page's own. */
function usePageHolders(view: View, streamed: LiveCoinStats | null): number | null {
  const { coin } = useHomeCoin(view.identity.coinType, streamed);
  return newestHolders(streamed?.holderRead, coin && holderReadOf(coin), view.holders);
}

/** That count for its cell: undefined while Home's first read is out. It asks the read itself, which a page without its pool still makes. */
function useHoldersCell(view: View, streamed: LiveCoinStats | null): number | null | undefined {
  const holders = usePageHolders(view, streamed);
  const { firstLoading } = useHomeCoin(view.identity.coinType, streamed);
  return holders ?? (firstLoading ? undefined : null);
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

/** `streamed` is every live frame: the holders and 24h volume take the newest one over the reads. */
function ProgressFacts({ view, tradeId, streamed, displayedFdv, inHeader = false }: Readonly<{ view: View; tradeId: string | null; streamed: LiveCoinStats | null; displayedFdv: string | null; inHeader?: boolean }>) {
  const { venue, lifecycle } = view;
  const holders = useHoldersCell(view, streamed);
  const market = useHomeCoinMarket(view.identity.coinType, streamed);
  // The same five the graduated page reads, so one coin does not describe itself two ways as it
  // crosses.
  //
  // `null` and `undefined` are not the same absence, and the row turns on the difference. `null` is
  // a cell this coin can never fill -- a curve coin has no pool, so Liquidity has nothing to say and
  // goes. `undefined` is a figure that has not arrived: that cell stays, holding its place with a
  // dash, because dropping it and putting it back when the read lands is what moved the chart 0.17
  // on a graduated coin whose liquidity was missing.
  const cells = rowFacts(marketFacts(market, holders, poolFacts(view), displayedFdv ?? market.fdvUsd ?? null), inHeader);
  if (cells.every((fact) => fact.inHeader) && !venue) return null;
  return <dl className={styles.stats} data-layout-inset="">
    {cells.map(({ value, ...fact }) => (
      <Fact key={fact.label} {...fact}>
        {value === undefined ? ABSENT : fact.label === "24h volume" ? value : <LiveFigureCue tradeId={tradeId} value={String(value)}>{value}</LiveFigureCue>}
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
  const { inputs, bondAmount, progress } = view;
  const projected = useBondPreview(inputs?.quoteReserve, inputs?.graduationTarget);
  if (view.lifecycle === "migration_ready") return <div className={styles.migrationState}><strong>Graduation target reached</strong><span>Migration pending</span></div>;
  if (inputs?.quoteReserve == null || inputs.graduationTarget === null) return null;
  const percent = progress === null ? null : bondPercent(progress);
  const left = inputs.graduationTarget - inputs.quoteReserve;
  const filling = left > NOTHING_LEFT;
  return <div className={styles.bond}>
    <BondSummary percent={percent} tradeId={tradeId} estimate={projected !== null && progress !== null && projected > progress ? projected : null}
      remaining={filling ? bondAmount(left) : null} target={bondAmount(inputs.graduationTarget)} />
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
      {tab === "fees" && <CoinFeeTotals launchId={launchId} expected={expected} graduated={graduated} {...creatorRights(view)}
        units={{ ...view.identity, memeDecimals: view.memeDecimals, quoteDecimals: view.quoteDecimals }} />}
      <FeesCard view={view} liveSplit={liveSplit} open={tab === "fees"} config={poolFees?.config} />
    </>,
  };
  return <section className={styles.card} data-coin-surface="" aria-label="Coin details">
    {cover}
    <CoinDetailTabs tabs={tabs.map(([value, label]) => ({ value, label, panel: panels[value] }))}
      value={tab} onChange={(next) => {
        if (next === "fees") setFeesOpened(true);
        select(next);
      }} />
    {!view.curve && about}
  </section>;
}

function AllocationCard({ view }: Readonly<{ view: View }>) {
  const { curve, identity, lifecycle, fresh } = view;
  const now = useChartClock(60_000, true);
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
    { key: "curve", name: "Curve", label: "Bonding curve", bps: curve.plan.curveMemeBps, tone: "public" as const },
    { key: "pool", name: "Pool", label: "Liquidity pool", bps: curve.plan.lpMemeBps, tone: "pool" as const },
    { key: "protocol", name: "Blast", bps: curve.plan.protocolMemeBps, tone: "blast" as const },
    ...recipients.map(row => ({ key: row.key, name: shortId(row.recipient.destination), bps: row.memeBps, tone: "other" as const,
      label: <RecipientAddress address={row.recipient.destination} /> })),
  ];
  const burns = burnFigures(fresh, view.economics?.inputs, view.inputs, graduated);
  const amount = (n: bigint) => <CopyValue value={atomsGrouped(n, memeDecimals) + " " + symbol} label="token amount">
    <span className={styles.supplyAmount}>{compactTradeValue({ n, scale: memeDecimals }, symbol)}</span>
  </CopyValue>;
  return <Card title="Tokenomics">
    <CoinAge at={launch.createdAtMs} now={now} />
    <dl className={styles.facts}>
      {/* The minted supply heads a ledger: once anything burned or graduation moved it, the rows below say how. */}
      <Fact label={(burns.burned ?? ZERO) > ZERO || migration ? "Total supply at launch" : "Total supply"}>{amount(initialSupply)}</Fact>
      <BurnFacts burns={burns} amount={amount} />
      {migration && <GraduationFacts migration={migration} curveMeme={economics?.curveMeme ?? null} initialSupply={initialSupply} burned={burns.burned} amount={amount} />}
    </dl>
    <p className={styles.splitTitle}>Initial allocation</p>
    <div className={styles.breakdown}><AllocationDonut label="Initial allocation"
      portions={portions.map(({ bps, ...portion }) => ({ ...portion, bps: Number(bps), value: bpsPercent(bps) }))} /></div>
    {!graduated && economics && <dl className={styles.facts}>
      <Fact label="Projected sales at graduation">{amount(economics.curveMemeReleased)}</Fact>
    </dl>}
  </Card>;
}

type AmountView = (n: bigint) => ReactNode;

/** An amount, then its share of the launch's supply in a quieter voice. */
/** A burn row's value, led by the flame so every burn figure reads as one family. */
function Burned({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.burnedFigure}><BurnIcon className={styles.burnedIcon} />{children}</span>;
}

function SupplyShare({ n, supply, amount }: Readonly<{ n: bigint; supply: bigint | null; amount: AmountView }>) {
  return <Burned>{amount(n)}{supply !== null && <span className={styles.burnedShare}>{supplyShare(n, supply)}</span>}</Burned>;
}

type Migration = NonNullable<NonNullable<View["curve"]>["launch"]["migration"]>;

/** What graduation sold, disposed and left. Its disposal is left out when Total burned already says the same figure. */
function GraduationFacts({ migration, curveMeme, initialSupply, burned, amount }: Readonly<{
  migration: Migration; curveMeme: bigint | null; initialSupply: bigint; burned: bigint | null; amount: AmountView;
}>) {
  const { disposedMeme, totalSupplyAfter } = migration;
  return <>
    {curveMeme !== null && <Fact label="Sold on the curve">{amount(curveMeme - disposedMeme)}</Fact>}
    {disposedMeme > ZERO && disposedMeme !== burned && <Fact label={totalSupplyAfter < initialSupply ? "Burned at graduation" : "Sent to the burn address at graduation"}>
      <Burned>{amount(disposedMeme)}</Burned>
    </Fact>}
    <Fact label="After graduation">{amount(totalSupplyAfter)}</Fact>
  </>;
}

/** One burn total, with the per-sell rate kept separate. */
function BurnFacts({ burns, amount }: Readonly<{ burns: BurnFigures; amount: AmountView }>) {
  const { sell, supply } = burns;
  const total = burnTotal(burns);
  return <>
    {total !== null && <Fact label={total.projection ? "Burn" : "Burned"}
      note={total.projection ? "Estimated total burn at graduation. This includes coins already burned or set aside and the expected unsold supply." : undefined}>
      <SupplyShare n={total.atoms} supply={supply} amount={amount} />
    </Fact>}
    {sell && <Fact label="Sell burn"><Burned>{sell.active ? `${sell.rate} of each sell` : `${sell.rate} until graduation`}</Burned></Fact>}
  </>;
}

/** Who the launch pays: a creator still to claim, or the holder of the fee cap. Unknown until the launch is read. */
function creatorRights({ fresh }: View) {
  return { recipientPending: fresh?.creatorRecipient != null, capId: fresh ? fresh.curveFeeCapId ?? null : undefined };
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
    defaults.isFetching ? <SkeletonLine label="Checking fee policy" /> :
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
          <dt><RecipientAddress address={destination.address} fee /></dt>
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
      {inputs.virtualQuote !== null ? <Fact label="Amount used to set the price" note={START_AMOUNT_NOTE}>{amount(inputs.virtualQuote)}</Fact> : null}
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
            {inputs.virtualQuote !== null ? <Fact label="Amount used to set the price" note={START_AMOUNT_NOTE}>{amount(inputs.virtualQuote)}</Fact> : null}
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
      <KitButtonLink href={link.url} key={link.label} rel="noopener noreferrer" size="xs" target="_blank">
        {link.label === "Telegram" ? <TelegramIcon /> : null}
        {link.label}
      </KitButtonLink>
    ))}
  </div>;
}

function CoinPageHeader({ page, view, details, marks, marketCatchingUp, compact }: Readonly<{
  page: CoinPage; view: View; details: LaunchPageDetails | null; marks: CoinMarks; marketCatchingUp: boolean; compact: boolean;
}>) {
  return <>
    <PageBack header />
    {!compact && <>
      <Identity page={page} view={view} details={details} marks={marks} compact={false} />
      {page.confirmed && <RecentCoins coinType={view.identity.coinType} quoteType={view.identity.quoteType} symbol={view.identity.symbol}
        iconUrl={view.identity.iconUrl || details?.iconUrl || null} />}
    </>}
    {!page.confirmed ? <EmptyState framed title="Launch could not be confirmed" role="alert" action={<KitButtonLink href={`/coin/${page.launchId}`}>Reload</KitButtonLink>}>The launch could not be read. Try again in a moment.</EmptyState> : null}
    {!marketCatchingUp && (page.curve.state === "stale" || page.coin.state === "stale" || page.venue?.state === "stale") ? <p className={styles.notice} role="status">Market data is reconnecting. Trading follows the latest chain read.</p> : null}
    {page.conflict && !marketCatchingUp ? <p className={styles.notice} role="status">Live data is catching up with this launch. Trading follows the latest chain read.</p> : null}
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
  const { play } = useFeelSound();
  const live = useLiveCoin({ coin, pools: poolKey ? [poolKey] : [], expected, enabled: liveOn, onMigration: (graduated) => {
    celebrateMigration(graduated);
    play({ kind: "graduation" }, { id: "graduated:" + graduated });
  } });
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

function livePriceCursor(price: ReturnType<typeof useChartPriceRead>) {
  return price?.price != null && !price.quiet ? price.cursor : null;
}

// Keep the chart, desktop checks and dock verdict on the same trade or gap repair.
const LiveCurveView = createContext<View | null>(null);

/** The activity card with what a phone has no side panel for: the Checks above it, read before the tape (Popular gap plan, item 3), and the creator's fees after it. */
function LaunchActivity({ children, creator, page, view, details, poolKey, expected }: Readonly<{
  children: ReactNode; creator: PoolFeeSetup | null; page: CoinPage; view: View; details: LaunchPageDetails | null; poolKey: string | null; expected: ExpectedDeployment | null;
}>) {
  const phone = usePhoneLayout();
  if (!phone) return <>{view.identity.coinType && <SkeletonBox className={styles.phoneChecksPreview} />}{children}</>;
  return <>
    <BondingChecks view={view} page={page} poolKey={poolKey} expected={expected} />
    {children}
    <CoinCreatorFees setup={creator} launchId={page.launchId} view={view} details={details} expected={expected} />
  </>;
}

function CoinMarket({ snapshot, page, details, identity, chart, activity, poolKey, checkpoint, expected, creator, children }: Readonly<{
  children: ReactNode;
  creator: PoolFeeSetup | null;
  snapshot: View; page: CoinPage; details: LaunchPageDetails | null; identity: ReactNode; chart: ReactNode; activity: ReactNode; poolKey: string | null; checkpoint: number | null; expected: ExpectedDeployment | null;
}>) {
  const { tick, lastTrade, receivedAt, liveOn, live, stats, graduated, lifecycle, view } =
    useMarketFigures(page, snapshot, poolKey, checkpoint, expected);
  const tradeId = tick?.showCue ? tick.trade.cursor : null;
  // The best known price at once; after the viewer's own trade, only one that includes it. A trade
  // newer than the page means the curve has left its opening price.
  const traded = useTradedSince(snapshot.identity.coinType, poolKey, checkpoint);
  const priceRead = useChartPriceRead(poolKey, null, page.launchId, openingCurvePrice(page, traded));
  const price = priceRead?.price != null ? priceRead : null;
  const units = priceUnits(view);
  const displayedFdv = useDisplayedFdv(view, price);
  const { changeBps, dayPeriod, day, lastDay } = useHeaderMove(snapshot.identity.coinType, live.stats, units, price, live.joining);
  const context = coinTradeSource(view, poolKey, lastTrade, receivedAt, !!chart);
  const recent = context && !chart && <ChartLastTrade placement="headline" />;
  const currency = useCoinPriceCurrency();
  const returns = useCoinReturns({ coinType: view.identity.coinType, decimals: units?.memeDecimals, enabled: !!chart, day, lastDay, stats,
    live: liveUsdPrice(units, currency, priceRead), launchedMs: view.curve?.launch.createdAtMs });
  // While the quote rate is read the card would freeze a quote-coin snapshot; it waits for the rate.
  const sharePrice = useSharePrice(page.launchId, view, checkpoint, priceRead, poolKey !== null);
  const boughtName = useBoughtName(promotedLaunch({ page, view, details }));
  const share = currency?.reading ? null : shareModel(page, view, details, sharePrice, currency?.late ? null : currency?.rate, boughtName);
  const risk = useCoinRisk(share, page, view, live, graduated, expected);
  const graduation = curveGraduation(graduated, lifecycle, view);
  const inHeader = Boolean(chart);
  return <LiveCurveView value={view}><CoinLink value={launchLink(boughtName, page.launchId, view.identity.coinType)}>
  <ChartPriceLaunch value={{ poolKey, launchId: page.launchId }}><ChartTradeContext value={context}><ChartMarketCapSupply value={circulatingSupply(view)}><GraduationLevel value={graduation}>
    <div className={styles.market} {...indexedMarketTiming(page, graduated)}>
      {liveOn ? <LifecycleRefresh initial={snapshot.lifecycle} lifecycle={lifecycle} /> : null}
      <CoinMarketCards displayedFdv={displayedFdv} graduated={graduated} view={view} tick={tick} tradeId={tradeId} stats={stats} streamed={live.stats} joining={live.joining} chart={chart} returns={returns} activity={<LaunchActivity creator={creator} page={page} view={view} details={details} poolKey={poolKey} expected={expected}>{activity}</LaunchActivity>}
        identity={identity} meta={launchHeaderMeta({ expected, poolKey, page, view, details, share, sharePending: currency?.reading, risk })}
        price={<MarketPrice priced={poolKey !== null} units={units} read={priceRead} tradeId={tradeId ? livePriceCursor(price) : null}
          facts={inHeader ? <CoinHeaderFacts view={view} streamed={live.stats} graduated={graduated} price={priceInView(price)} tradeId={tradeId} /> : null}
          showCurrency={!chart && view.identity.quoteType !== null} changeBps={changeBps} dayPeriod={dayPeriod} coinType={view.identity.coinType}
          quoteType={view.identity.quoteType} activity={recent} />}
        foot={<span className={styles.byline}><CreatorByline page={page} view={view} />{view.identity.coinType ? <CoinTypeTag coinType={view.identity.coinType} /> : null}</span>} />
    </div>
  </GraduationLevel></ChartMarketCapSupply></ChartTradeContext></ChartPriceLaunch>
  <CoinSounds coinType={view.identity.coinType} poolKey={poolKey} quoteDecimals={view.quoteDecimals} />
  {children}
  </CoinLink></LiveCurveView>;
}

/** Only a curve still raising has a graduation ahead of it. */
function curveGraduation(graduated: boolean, lifecycle: string | null, view: View): Graduation | null {
  const price = graduated || lifecycle === "migration_ready" ? null : graduationPrice(view.economics?.inputs);
  if (price === null) return null;
  // The bonding bar's own target, so the line and the bar name one number.
  const target = view.inputs?.graduationTarget;
  return { price, target: target == null ? null : view.bondText(target) };
}

/**
 * The share card's price: the headline's own, which the card waits for (`capPending`) while the headline does, or
 * while live data has not confirmed its price or rate: a card is a picture that stays. With
 * no headline price it is the curve's price as the page read it, never one from before the viewer's own trade.
 */
function useSharePrice(launchId: string, view: View, checkpoint: number | null, read: ChartPriceRead | null, priced: boolean) {
  const ownTrade = useOwnTradeCheckpoint(launchId);
  const late = useCoinPriceCurrency()?.late === true || read?.behindFence === true;
  const beforeOwnTrade = ownTrade !== null && (checkpoint === null || checkpoint < ownTrade);
  const curvePrice = view.lifecycle === "migrated" || beforeOwnTrade ? null : view.economics?.price;
  return { price: read?.price ?? curvePrice, capPending: priced && (read === null || late), capLate: priced && late, ownTrade };
}

/** The share card's facts, from the figures the page already shows. */
function shareModel(page: CoinPage, view: View, details: LaunchPageDetails | null, price: ReturnType<typeof useSharePrice>, rate: string | null | undefined, boughtName: string | null) {
  const { identity, curve } = view;
  return coinShareModel({
    page, coinType: identity.coinType, symbol: identity.symbol, name: identity.name ?? null,
    iconUrl: identity.iconUrl || details?.iconUrl || null, quoteSymbol: identity.quoteSymbol, quoteDecimals: view.quoteDecimals,
    lifecycle: view.lifecycle, progress: view.progress, curve, economics: view.economics,
    ...price, rate, boughtName,
    description: details?.tagline.trim() || curve?.launch.metadata?.description,
  });
}

function CoinAddress({ coinType }: Readonly<{ coinType: string }>) {
  return <span className={styles.coinAddress}><CoinTypeTag inline coinType={coinType} /></span>;
}

function useCreatorCredit(page: CoinPage, view: View, details: LaunchPageDetails | null, expected: ExpectedDeployment | null) {
  const dev = devWallet(page);
  const author = useMakerProfile(page, view);
  const callsign = author?.callsign;
  // Only an account's first caps claim can establish the X recipient.
  const assigned = details?.creatorFeeAssignment?.handleAtAssignment;
  const claimant = assigned && view.coin?.creatorSource === "claim" && !view.fresh?.creatorRecipient ? view.coin.creator : null;
  const withdrew = useCreatorWithdrawal(page.launchId, expected, claimant);
  // The X handle waits for the dev's profile, so a late picture never moves the fee link.
  const paid = withdrew && author !== undefined;
  const separate = !dev || dev !== claimant;
  return { callsign, assigned, paid, separate };
}

/** The coin's address, then who made it and who its fees go to, whose names arrive late. */
function LaunchAddresses({ page, view, details, expected }: LaunchHeaderProps & Readonly<{ expected: ExpectedDeployment | null }>) {
  const { callsign, assigned, paid, separate } = useCreatorCredit(page, view, details, expected);
  return <span className={styles.addresses}>
    {view.identity.coinType && <CoinAddress coinType={view.identity.coinType} />}
    <LaunchName page={page} view={view} details={details} />
    <CreatorByline page={page} view={view} handle={paid && !separate ? assigned : undefined} />
    {paid && assigned && (separate || callsign) && <KitButtonLink href={`https://x.com/${encodeURIComponent(assigned)}`}
      aria-label={`X fee recipient at launch @${assigned}`} title="Fee recipient at launch" prefetch={false}
      rel="noopener noreferrer" size="xs" target="_blank" variant="text"><XLogo />Fees @{assigned}</KitButtonLink>}
  </span>;
}

function LaunchChips({ page, view, details, expected, poolKey }: LaunchHeaderProps & Readonly<{ expected: ExpectedDeployment | null; poolKey: string | null }>) {
  const now = useCommitClock();
  const graduated = view.lifecycle === "migrated";
  const status = statusLabel(view.lifecycle, page.confirmed);
  return <CoinHeaderChips launchedMs={view.curve?.launch.createdAtMs ?? null} now={now}
    stage={status === "Bonding" || (graduated && view.venue) ? null : status} venue={graduated ? view.venue : null} graduated={graduated}
    links={<CoinProjectLinks links={details?.links ?? []} coinType={view.identity.coinType} />}>
    <BondingCheckVerdict inHeader view={view} page={page} poolKey={poolKey} expected={expected} />
  </CoinHeaderChips>;
}

function LaunchDevFollow({ page, view }: Readonly<{ page: CoinPage; view: View }>) {
  const callsign = useMakerProfile(page, view)?.callsign;
  return callsign ? <span className={styles.projectActions}><PostFollow key={callsign} callsign={callsign} persistent /></span> : null;
}

/** What a launch says in its header's first row. */
function launchHeaderMeta({ share, sharePending, risk, ...launch }: LaunchHeaderProps & Readonly<{
  expected: ExpectedDeployment | null; poolKey: string | null; share: CoinShareModel | null; sharePending?: boolean; risk: CoinRiskModel | null;
}>): CoinHeaderMeta {
  const { coinType, symbol, quoteType } = launch.view.identity;
  return {
    addresses: <LaunchAddresses {...launch} />,
    chips: <LaunchChips {...launch} />,
    status: <ServiceStatus mobile />,
    actions: <CoinActions floating share={share} sharePending={sharePending} risk={risk}
      follow={coinType && <FollowCoin coinType={coinType} symbol={symbol} quoteType={quoteType} />} />,
    promote: <LaunchPromoteLink {...launch} />,
    more: <LaunchDevFollow page={launch.page} view={launch.view} />,
  };
}

/** The dev of a first-launchpad coin, from the catalog: the indexer holds no launch for it. */
function CatalogDev({ dev }: Readonly<{ dev: string | null }>) {
  const author = useDevProfile(dev);
  if (!dev) return null;
  return <span className={styles.creator}>
    <CopyAddress inline fullValueTip value={dev} label="Dev" copyLabel="Copy dev wallet address" name={author ? `@${author.callsign}` : shortId(dev)} />
    {author && <CreatorProfileLink person={{ callsign: author.callsign, avatar_url: author.avatarUrl }} />}
  </span>;
}

/** What a listed coin says in its header's first row. Its dev's name and picture arrive late, so they go last. */
function PoolAddresses({ coinType, dev, promoted }: Readonly<{ coinType: string; dev: string | null; promoted: PromotedCoin }>) {
  return <span className={styles.addresses}>
    <CoinAddress coinType={coinType} />
    <LiveCoinName coin={promoted} />
    <CatalogDev dev={dev} />
  </span>;
}

function PoolChips({ coinType, launchedMs, links, ...where }: Readonly<{
  coinType: string; launchedMs: number | null | undefined; venue?: string; graduated: boolean; links: LaunchPageDetails["links"]; children?: ReactNode;
}>) {
  return <CoinHeaderChips {...where} launchedMs={launchedMs} now={useCommitClock()} links={<CoinProjectLinks links={links} coinType={coinType} />} />;
}

/** A launch's moves and trades by window. Its own component, so a trade draws this block and not the page. Once it has graduated, others can open pools for it that Blast does not follow. */
function LaunchFlow({ coinType, graduated, joining, ...known }: Readonly<{ coinType: string | null; graduated: boolean; quote: string; stats: LiveCoinStats | null; quiet: QuietDay | null; joining: boolean }>) {
  const { coin, firstLoading } = useHomeCoin(coinType, known.stats);
  return <CoinFlow tracked={graduated} model={useCoinFlow({ ...known, activity: coin?.activity, waiting: joining || firstLoading })} />;
}

/** The chart comes first at every width, the price row as its head; without a chart the price row stands alone. */
function CoinMarketCards({ returns, displayedFdv, graduated, view, tick, tradeId, stats, streamed, joining, identity, meta, chart, activity, price, foot }: Readonly<{
  returns: CoinReturns; displayedFdv: string | null; graduated: boolean; view: View; tick: ReturnType<typeof useCoinTrade>["tick"]; tradeId: string | null; stats: LiveCoinStats | null;
  streamed: LiveCoinStats | null; joining: boolean; identity: ReactNode; meta: CoinHeaderMeta; chart: ReactNode; activity: ReactNode; price: ReactNode; foot: ReactNode;
}>) {
  const phone = usePhoneLayout();
  const coinType = view.identity.coinType;
  const position = <CoinPositionSlot preview={!phone} />;
  // The header over a chart carries volume, liquidity and holders (`CoinHeaderFacts`); the row under the chart hides them there.
  const inHeader = Boolean(chart);
  const overview = graduated
    ? <><GraduatedMarketOverview displayedFdv={displayedFdv} view={view} tick={tick} tradeId={tradeId} stats={stats} streamed={streamed} inHeader={inHeader} />{position}</>
    : view.curve && view.inputs ? <section className={styles.curveMetrics} aria-label="Launch progress">
        <div className={styles.marketStats}><ProgressFacts displayedFdv={displayedFdv} view={view} tradeId={tradeId} streamed={streamed} inHeader={inHeader} /></div>
        {position}
        <div className={styles.progressCard}><RaiseProgress view={view} tradeId={tradeId} /></div>
      </section> : position;
  if (!chart) return <>{price}{overview}{activity}</>;
  return <CoinTerminal coin={{ key: coinType ?? view.identity.symbol, coinType: coinType ?? undefined, iconUrl: view.identity.iconUrl, symbol: view.identity.symbol }} identity={identity} meta={meta} price={price} foot={foot}
    recentCoins={<RecentCoins coinType={view.identity.coinType} quoteType={view.identity.quoteType} symbol={view.identity.symbol} iconUrl={view.identity.iconUrl} />}
    flow={<LaunchFlow coinType={view.identity.coinType} graduated={graduated} quote={view.identity.quoteSymbol} stats={streamed} quiet={view.quiet} joining={joining} />}
    returns={returns} chart={chart} overview={overview} activity={activity} />;
}

/** A listed coin's last trade, from any of its pools, for the flag on the chart of `chartPool`. It is there before the first trade, so that one counts as new. */
function listedTradeSource(cue: CoinTradeCue | null, quote: PoolQuote, chartPool: VenuePoolKey) {
  return { poolKey: null, chartPool, placement: "candle" as const, ...(cue ?? { trade: null, receivedAt: null, decimals: quote.decimals, symbol: quote.symbol, quoteType: quote.coinType }) };
}

function coinTradeSource(view: View, poolKey: string | null, trade: ReturnType<typeof useCoinTrade>["lastTrade"], receivedAt: number | null, charted: boolean) {
  if (!poolKey || !view.identity.coinType) return null;
  return {
    poolKey, trade, receivedAt, decimals: view.quoteDecimals, symbol: view.identity.quoteSymbol,
    quoteType: view.identity.quoteType, placement: charted ? "candle" as const : "headline" as const, tradeUsd: trade?.volumeUsd,
  };
}

/**
 * Home's read of this coin (one shared entry: every figure below reads the same request), and the streamed stats
 * once they are newer than it. A coin Home does not list keeps the stream's numbers alone.
 */
function useHomeCoin(coinType: string | null, streamed: LiveCoinStats | null) {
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
  const answered = data?.coins.find((item) => coinKey(item.coin_type) === key) ?? null;
  const coin = useCurrentDexDay(answered);
  const stats = coin ? statsAfterRead(streamed, data?.as_of.checkpoint ?? null) : streamed;
  const pending = Boolean(coinType && (!data || isError || isPlaceholderData || isStale));
  const statsRetry = statsRetrying(data, answeredAt({ dataUpdatedAt, errorUpdatedAt }), openedAt);
  const covered = coin && data ? marketClock(data, coin.presale_id ?? coin.coin_type).as_of?.checkpoint : undefined;
  return { coin, dexDay: lastDexCount(answered), stats, covered, ...leadingStats(data, coin, streamed), isLoading, firstLoading: isLoading && !isFetched, failed: isError, readAt: coin ? marketValuesAt(data, coin, dataUpdatedAt) : dataUpdatedAt, pending, statsRetry, asOf: coin ? data?.as_of.timestamp_ms ?? undefined : undefined };
}

/** Which figures the stream says for a coin beside Home's, whose answer is `page`. */
function leadingStats(page: unknown, coin: HomeCoin | null, streamed: LiveCoinStats | null) {
  return {
    /** Newer than Home's price, which can be one kept from an earlier page. */
    priceStats: coin ? statsAfterRead(streamed, marketValuesCheckpoint(page, coin)) : streamed,
    /** Says the move, rather than Home (`frameLeadsMove`). */
    moveStats: !streamed || !coin || frameLeadsMove(page, coin, streamed.checkpoint) ? streamed : null,
    /**
     * Says the header's move. The day window's own leads for the two minutes it serves there, a newer Home read included: Home
     * measures from another opening, and would turn the figure over on each read, beside a block that keeps the window's.
     */
    windowStats: streamed && streamed.windows["24h"].changeBps !== null ? streamed : null,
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
 * Without a pool yet, the money buyers have paid into the curve: what a seller can sell into, as Trending shows it.
 * None is left once the coin graduates, whatever an older read says.
 */
function curveMoney(coin: HomeCoin | null, streamed: LiveCoinStats | null, stats: LiveCoinStats | null): string | null {
  if (streamed?.lifecycle === "migrated") return null;
  return stats?.curveUsd ?? coin?.curve_liquidity?.usd ?? null;
}

/**
 * Home's read of one coin (the 24h volume, holder count and FDV every list shows), with the streamed stats once
 * they are newer than it. A coin Home does not list keeps the stream's numbers alone.
 */
function useHomeCoinMarket(coinType: string | null, streamed: LiveCoinStats | null, legacy?: LegacyMarketInput) {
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
    curveUsd: curveMoney(coin, streamed, stats),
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
 * Home's move measured again at a price of `asOf`, from the day's open: undefined once that open no longer serves
 * (`dayOpenServes`), or for a price from after a young coin's first day. A price older than Home's is measured too: beside it,
 * Home's own move could have the wrong sign. `atPrice` says that this is not Home's own.
 */
function changeSinceDayOpen(coin: HomeCoin, usdPrice: string, asOf: number, serves: (priceAsOf: number) => boolean): HomeMove {
  const open = coin.live_inputs?.open_24h_usd;
  const repriced = coinAtPrice(coin, { coin_type: coin.coin_type, usd_price: usdPrice, as_of_ms: Math.max(asOf, coin.price_as_of_ms ?? 0) });
  // The same row back: the coin is not priced yet.
  if (repriced === coin || coin.change_24h_bps === null && open == null) return { bps: coin.change_24h_bps, atPrice: false };
  // An answer without its open: what its own price and move say of it.
  if (open == null) return { bps: Number(coin.price_usd) > 0 ? Math.round((10_000 + coin.change_24h_bps!) * (Number(usdPrice) / Number(coin.price_usd)) - 10_000) : null, atPrice: true };
  const from = coin.change_24h_from_ms;
  const measured = serves(asOf) && (from == null || asOf < from + HOME_WINDOW_MS["24h"]);
  return { bps: measured ? changeSince(usdPrice, open) : undefined, atPrice: measured };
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
  const { coin, stats, checkpoint, priceCheckpoint, isLoading, failed, readAt, asOf: homeAsOf, ...lead } = useHomeCoin(coinType, streamed);
  // The tile keeps a move past those two minutes, so there the newer answer leads.
  const moveStats = (!tile && lead.windowStats) || lead.moveStats;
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
function useHeaderMove(coinType: string | null, streamed: LiveCoinStats | null, units: PriceUnits | null, price: KnownChartPrice | null, streamJoining: boolean) {
  const header = useHomeDayChange(coinType, streamed, units, streamJoining)(price);
  const last = useHomeDayChange(coinType, streamed, units, streamJoining, true)(price);
  const fullDay = (move: typeof header) => move.period === "24h" ? move : undefined;
  return { changeBps: header.bps, dayPeriod: header.period, day: fullDay(header)?.bps, lastDay: fullDay(last) };
}

/**
 * The figures Home's row answers, with the stream's own where the frame carries them.
 *
 * They are lifted out of the hook rather than written inline because every one of them is a plain
 * read with no state behind it, and leaving them there pushed the hook past the complexity the
 * react-doctor gate allows.
 *
 * `stats` is already newer than the read where it is non-null (`statsAfterRead`), so preferring it
 * is never showing something older. Liquidity stays on the read: the frame sends it
 * in quote atoms, and converting them needs `quote_usd` and `quote_decimals` applied, which is its
 * own change rather than a line in this one.
 */
function rowFigures(coin: HomeCoin | null, stats: LiveCoinStats | null) {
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
  /** Undefined while Home's read is on its way, so the cell waits; null when nobody counts them. */
  holders: number | null | undefined,
  pool: Readonly<{ exists: boolean; dayVolume: DayVolume | null; untracked?: boolean }>,
  fdvUsd: string | null,
): readonly MarketFact[] {
  const fdv = fdvUsd === null ? null : readableUsd(fdvUsd);
  // Liquidity, Buyers and Top have no answer in the page's own read, so on first paint they are a
  // skeleton rather than nothing: the row is five cells wide before the figures arrive and five
  // after, and the cards under it do not move when they land. A coin still on its curve has no pool:
  // its Liquidity is the money in the curve.
  //
  // Top is answered by the frame as well now, which shortens its wait on a live coin but does not
  // remove it: the first frame arrives after the first paint like the read does, and until one of
  // the two lands the cell still holds its place.
  // Untracked pools have no launch metrics to wait for. Speculative cells add a whole row on phones.
  const waiting = market.launchPending && !pool.untracked ? market.figurePending : undefined;
  const depth = market.liquidityUsd ?? (pool.exists ? null : market.curveUsd);
  const liquidity = depth === null ? waiting ?? (pool.exists ? undefined : null) : readableUsd(depth);
  // The page's own read answers the day's volume, so the cell is never a skeleton when the page can
  // fill it: Home's figure when Home has one, the page's when it does not.
  const volume = market.volume ?? (pool.exists && !market.hasVolumeSource && pool.dayVolume ? <VolumeText volume={pool.dayVolume} /> : undefined);
  return coinMarketFacts({ liquidity, volume, buyers: market.buyers, holders, top: market.topShareBps,
    topExcludesServices: market.topExcludesServices, fdv, waiting, holdersWaiting: market.figurePending, timing: market, fdvTiming: market.fdvTiming });
}

/** What the page's own read can say about the coin's pool, for the cells Home has not answered yet. */
function poolFacts(view: View): Readonly<{ exists: boolean; dayVolume: DayVolume | null }> {
  return { exists: view.pool !== null && view.pool !== undefined, dayVolume: ownDayVolume(view.coin?.stats.day) };
}

type DayVolume = Pick<MarketVolume, "text" | "label" | "partial">;

/** The page's own sum of the day. It leaves out trades without a price and does not say whether there were any, so its label says only what it adds up. */
function ownDayVolume(day: NonNullable<View["coin"]>["stats"]["day"] | undefined): DayVolume | null {
  if (day?.volumeUsd == null) return null;
  const text = readableUsd(day.volumeUsd);
  if (day.trades === 0) return { text, label: `24h volume: ${text}` };
  return Number(day.volumeUsd) > 0 ? { text, label: `24h volume: ${text} (trades with a price)`, partial: true } : null;
}

function GraduatedMarketOverview({ view, tick, tradeId, stats, streamed, displayedFdv, inHeader = false }: Readonly<{
  displayedFdv: string | null; inHeader?: boolean;
  view: View; tick: ReturnType<typeof useCoinTrade>["tick"]; tradeId: string | null; stats: LiveCoinStats | null; streamed: LiveCoinStats | null;
}>) {
  // Without the venue's read (an outage) the page shows no market figures, the day's volume among them.
  const market = useHomeCoinMarket(view.pool ? view.identity.coinType : null, streamed);
  // Until the chart answers, prefer live statistics, then trades and the pool read.
  // Home's row is older than all three on a coin being traded, so it is the last resort, not the first.
  const fdv = displayedFdv ?? stats?.fdvUsd ?? (tick ? tick.trade.fdvUsd : view.pool?.fdvUsd) ?? market.fdvUsd ?? null;
  const holders = useHoldersCell(view, streamed);
  return <MarketOverview facts={marketFacts(market, holders, poolFacts(view), fdv)} inHeader={inHeader}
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
  const quoteType = showMarket ? view.identity.quoteType : null;
  return { graduated, poolKey, marketKey, marketCatchingUp, marketOffline, showMarket, quoteType, showTheses: !showMarket || marketOffline, checkpoint: provenance?.checkpoint ?? null };
}

/**
 * The Checks card's source, from the row the facts row already paid for and the frame it already
 * receives.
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
function useBondingCheckSource(snapshot: View, page: CoinPage, poolKey: string | null, expected: ExpectedDeployment | null) {
  const view = useContext(LiveCurveView) ?? snapshot;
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
  const { coin, stats, firstLoading, statsRetry } = useHomeCoin(view.identity.coinType, live.stats);
  const dev = useCheckDev(page);
  const curve = curveChecks(view, page, useCoinPriceCurrency()?.rate);
  const fallback: CheckStats | undefined = curve?.warning ? { curve, unread: true } : undefined;
  const holders = usePageHolders(view, live.stats);
  const source = coin ? { coin, curve, streamed: stats, latest: live.stats, devHealth: live.devHealth, holders, liquidityUsd: rowFigures(coin, stats).liquidityUsd, dev, statsRetry } : null;
  return { source, fallback, loading: firstLoading };
}

function curveChecks(view: View, page: CoinPage, quoteUsd?: string | null) {
  const { curve, fresh, inputs, lifecycle, identity, quoteDecimals } = view;
  if (lifecycle === "migrated" || page.source.kind === "venue") return undefined;
  return curveRisk({
    plan: curve?.plan ?? fresh?.allocationPlan ?? null, economics: curve?.economics ?? null,
    virtual: inputs?.virtualQuote ?? fresh?.virtualQuote ?? null,
    target: inputs?.graduationTarget ?? fresh?.graduationTarget ?? null,
    raised: inputs?.quoteReserve ?? fresh?.realQuoteReserve ?? null,
    burns: burnFigures(fresh, view.economics?.inputs, inputs, false),
    quote: identity.quoteSymbol, quoteDecimals, quoteUsd,
    amount: n => quoteDecimals === null ? "—" : formatAmountShort(n, quoteDecimals),
    dev: devWallet(page), launcher: launchWallet(page),
  });
}

/**
 * The dev the Checks card leaves out of Largest holder: the current fee developer and their account's
 * callsign, from the byline's own cached profile read, so a dev holding through an account is
 * left out too. Unknown ownership leaves every holder in.
 */
function useCheckDev(page: CoinPage): CheckDev | undefined {
  const dev = devWallet(page);
  const author = useDevProfile(dev);
  return dev ? { address: dev, callsign: author && author.callsign } : undefined;
}

function BondingChecks({ view, page, poolKey, expected }: Readonly<{
  view: View; page: CoinPage; poolKey: string | null; expected: ExpectedDeployment | null;
}>) {
  const { source, fallback, loading } = useBondingCheckSource(view, page, poolKey, expected);
  const coinType = view.identity.coinType ?? "";
  const { rowRef, read, open, onOpenChange } = useCheckLinks(coinType, expected, devWallet(page));
  if (!coinType) return null;
  const stats = source ? checkStatsOf(source) : fallback;
  if (!stats) return loading ? <ChecksLoading /> : null;
  return <ChecksPanel stats={stats} coinType={coinType}
    linked={{ read, rowRef, open, onOpenChange, units: { symbol: view.identity.symbol, decimals: view.memeDecimals, iconUrl: view.identity.iconUrl } }} />;
}

/** The risk level beside Buy, or the header's three checks (`inHeader`), from the card's own source; it starts the card's linked-wallets read (`useCheckVerdict`). */
function BondingCheckVerdict({ view, page, poolKey, expected, inHeader }: Readonly<{
  inHeader?: boolean; view: View; page: CoinPage; poolKey: string | null; expected: ExpectedDeployment | null;
}>) {
  const { source, fallback, loading } = useBondingCheckSource(view, page, poolKey, expected);
  const { verdict, ...linked } = useCheckVerdict(source, loading, view.identity.coinType ?? "", expected, devWallet(page), fallback);
  return <CheckVerdict inHeader={inHeader} verdict={verdict} linked={{ ...linked, units: { symbol: view.identity.symbol, decimals: view.memeDecimals, iconUrl: view.identity.iconUrl } }} />;
}

/**
 * The share sheet's risk check: the Checks panel's figures and level with the header's holders and
 * Tokenomics' burn. It makes the panel's own linked-wallets read, seldom asked again, so a
 * card shared before the panel is on screen still counts Bundle.
 */
function useCoinRisk(share: CoinShareModel | null, page: CoinPage, view: View, { stats: streamed, devHealth }: LiveCoin, graduated: boolean, expected: ExpectedDeployment | null): CoinRiskModel | null {
  const { coin, stats: checked, statsRetry } = useHomeCoin(view.identity.coinType, streamed);
  const dev = useCheckDev(page);
  const holders = usePageHolders(view, streamed);
  const read = useCoinLinks(view.identity.coinType ?? "", expected, Boolean(view.identity.coinType));
  if (!share) return null;
  const curve = curveChecks(view, page);
  if (!coin && !curve?.warning) return null;
  const liquidity = coin ? rowFigures(coin, checked).liquidityUsd : null;
  const figures: CheckStats = coin
    ? checkStatsOf({ coin, curve, streamed: checked, latest: streamed, devHealth, holders, liquidityUsd: liquidity, dev, statsRetry })
    : { curve, unread: true };
  const links = withFewHolders(read, !!figures.holders);
  return coinRiskModel({
    share, ...judgedChecks(figures, linkedCheckState(links)), bundle: bundleFact(links), holders,
    liquidity: figures.liq?.text ?? null, burned: burnedText(view, graduated),
  });
}

/** Keep the risk card and Tokenomics on the same burn total. */
function burnedText(view: View, graduated: boolean): string | null {
  const total = burnTotal(burnFigures(view.fresh, view.economics?.inputs, view.inputs, graduated));
  if (!total || view.memeDecimals === null) return null;
  const amount = compactTradeValue({ n: total.atoms, scale: view.memeDecimals }, view.identity.symbol);
  return total.projection ? `${amount} est. at graduation` : amount;
}

function LegacyMarketDetails({ market, decimals, symbol, name, promotions }: Readonly<{ promotions: ReactNode; market?: LegacyCoinMarket; decimals: number; symbol: string; name: string }>) {
  const { totalSupplyAtoms, feeRate } = market ?? {};
  const { description, links } = poolCoinMetadata(market?.description);
  const [selected, select] = useState("supply");
  // The About block sits under the facts, as a curve coin's does: one heading, one hairline above it.
  const about = description || links.length ? <section className={styles.projectDescription}>
    <h3 className={styles.splitTitle}>About {name || symbol}</h3>
    {description && <p className={styles.tagline}>{description}</p>}
    {links.length > 0 && <AboutLinks links={links} />}
  </section> : null;
  const tabs = [];
  if (totalSupplyAtoms !== undefined) {
    const supply = BigInt(totalSupplyAtoms);
    tabs.push({ value: "supply", label: "Supply", panel: <Card title="Supply"><dl className={styles.facts}>
      <Fact label="Total supply"><CopyValue value={atomsGrouped(supply, decimals) + " " + symbol} label="token amount">
        <span className={styles.supplyAmount}>{compactTradeValue({ n: supply, scale: decimals }, symbol)}</span>
      </CopyValue></Fact>
    </dl></Card> });
  }
  if (feeRate !== undefined) tabs.push({ value: "fees", label: "Fees",
    panel: <Card title="Pool fees"><dl className={styles.facts}><Fact label="Pool trading fee">{feeRate / 10_000}%</Fact></dl></Card> });
  if (!about && !tabs.length) return promotions ? <div className={styles.details}>{promotions}</div> : null;
  return <div className={styles.details}>
    <section className={styles.card} data-coin-surface="" aria-label="Coin details">
      {tabs.length > 1 ? <CoinDetailTabs tabs={tabs} value={selected} onChange={select} />
        : tabs[0] && <div className={styles.detailPanel} data-kind={tabs[0].value}>{tabs[0].panel}</div>}
      {about}
    </section>
    {promotions}
  </div>;
}

/** A legacy coin's market read; it rests while the live screen's stream carries the coin's numbers. */
function useLegacyMarket(coinType: string, enabled: boolean, listening: boolean) {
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

type ListedMarket = Readonly<{
  untracked: boolean; homeMarket: ReturnType<typeof useHomeCoinMarket>; major: boolean; venue?: string;
}>;

/** A listed coin's figures, for its desktop header and the row under its chart. */
function listedFacts({ homeMarket, major, venue, untracked }: ListedMarket): readonly MarketFact[] {
  return marketFacts(homeMarket, homeMarket.holders ?? (homeMarket.launchPending && !untracked ? undefined : null), { exists: true, dayVolume: null, untracked },
    major ? null : homeMarket.fdvUsd ?? null)
    .map(fact => fact.label === "FDV" && fact.value == null ? { ...fact, value: homeMarket.fdvPending } : fact)
    // Keep the venue in its column if the pool read finishes without one of the primary figures.
    .filter(fact => (untracked && venue && (fact.label === "24h volume" || fact.label === "FDV"))
      || (fact.value != null && (!venue || fact.label !== "Buyers")));
}

/** Use the chart’s indexed pool history and the same circulating supply as the headline. */
function ListedHeaderFacts({ read, coinType, ...listed }: ListedMarket & Readonly<{
  read: ChartPriceRead | null; coinType: string;
}>) {
  const { launchPending, figurePending } = listed.homeMarket;
  return <CoinHeaderFactRow listed countsHolders={!listed.untracked || listed.homeMarket.holders != null} facts={listedFacts(listed)} pending={launchPending ? figurePending : undefined}
    coinType={coinType} price={read?.price == null ? null : priceInView(read)} tradeId={livePriceCursor(read)} />;
}

/**
 * A listed coin's trades by window: its message's windows once it has them, and until then Home's day or the DEXes' where they
 * count one. SUI has no such day. `flowUnderChart`: a visit without the block's place has dollars for the day, so they stand
 * under the chart, where the ticket stays still, for as long as the page is open.
 */
function useListedFlow({ coin, dexDay, firstLoading }: Pick<ReturnType<typeof useHomeCoin>, "coin" | "dexDay" | "firstLoading">, { quote, streamed, joining }: Readonly<{ quote: string | null; streamed: LiveCoinStats | null; joining: boolean }>) {
  const model = useCoinFlow({ stats: streamed, quote: quote ?? "", activity: coin?.activity, day: dexDay, waiting: joining || firstLoading });
  useListedFlowPlace(quote === null ? null : model);
  const { coinFlow } = useShellPrefs();
  const [underChart, setUnderChart] = useState(false);
  if (!underChart && !coinFlow && model["24h"]?.dollars) setUnderChart(true);
  return { flow: quote !== null && <CoinFlow tracked model={model} />, flowUnderChart: underChart };
}

function LegacyOverview({ inHeader, ...listed }: ListedMarket & Readonly<{ inHeader: boolean }>) {
  const phone = usePhoneLayout();
  const { homeMarket, venue } = listed;
  const facts = listedFacts(listed);
  return <>
    <MarketOverview facts={venue ? [...facts, { label: "DEX", value: <DexIdentity venue={venue} iconOnly size={18} /> }] : facts} inHeader={inHeader} timing={homeMarket} />
    <CoinPositionSlot preview={!phone} />
  </>;
}

/**
 * The Checks card's source on an older graduated coin: Home's row for it (its trader stats and top
 * holders, the same read the overview already makes) and the pool's frame. The row counts no
 * dev share for a first-launchpad coin, so Largest holder leaves no dev out, and the Dev row shows only where the row names one.
 */
function useLegacyCheckSource(coinType: string, { stats: streamed, devHealth }: LiveCoin): { source: CheckSource | null; loading: boolean } {
  const { coin, stats, firstLoading, statsRetry } = useHomeCoin(coinType, streamed);
  return { source: coin ? { coin, streamed: stats, latest: streamed, devHealth, liquidityUsd: rowFigures(coin, stats).liquidityUsd, statsRetry } : null, loading: firstLoading };
}

type LegacyCheckProps = Readonly<{ coinType: string; live: LiveCoin; units: LinkedUnits }>;

function LegacyChecks({ coinType, live, units }: LegacyCheckProps) {
  const { source, loading } = useLegacyCheckSource(coinType, live);
  const { rowRef, read, open, onOpenChange } = useCheckLinks(coinType, null);
  if (!source) return loading ? <ChecksLoading /> : null;
  return <ChecksPanel stats={checkStatsOf(source)} coinType={coinType} linked={{ read, rowRef, open, onOpenChange, units }} />;
}

function LegacyCheckVerdict({ coinType, live, units, inHeader }: LegacyCheckProps & Readonly<{ inHeader?: boolean }>) {
  const { source, loading } = useLegacyCheckSource(coinType, live);
  const { verdict, ...linked } = useCheckVerdict(source, loading, coinType, null, null);
  return <CheckVerdict inHeader={inHeader} verdict={verdict} linked={{ ...linked, units }} />;
}

/** A phone has no side panel: an older graduated coin's Checks sit above its activity tabs, as a curve coin's do. */
function LegacyPhoneChecks({ show, ...props }: LegacyCheckProps & Readonly<{ show: boolean }>) {
  const phone = usePhoneLayout();
  if (!show) return null;
  return phone ? <LegacyChecks {...props} /> : <SkeletonBox className={styles.phoneChecksPreview} />;
}

/** A listed coin can have tracked balances without Blast launch checks. */
function legacyCheckSlots(graduated: boolean, props: LegacyCheckProps, major: boolean) {
  const tracked = !major && countsHolders(props.coinType);
  return {
    ...(graduated ? { verdict: <LegacyCheckVerdict {...props} />, checks: <LegacyChecks {...props} /> } : {}),
    holderMap: graduated || tracked ? { coinType: props.coinType, expected: null, units: props.units, dev: null } : undefined,
  };
}

/** A coin whose holders are not counted reads back none, which would say nobody holds it. Its vestings keep their own tab. */
const NO_HOLDERS = { holders: null, holderSummary: undefined };

type SuiCirculation = Readonly<{ atoms: string; expiresAt: number }>;

/** Re-read the server source at UTC month-end, or after a failed read, a minute apart at least. A suspended tab checks on return. */
function RefreshCirculation({ expiresAt, expire }: Readonly<{ expiresAt?: number; expire: (at: number) => void }>) {
  const router = useRouter();
  const asked = useRef(0);
  useEffect(() => {
    // Without a figure the page has just asked for one.
    if (!expiresAt && !asked.current) asked.current = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const due = () => expiresAt && Date.now() < expiresAt ? expiresAt : asked.current + 60_000;
    function schedule() {
      timer = setTimeout(check, Math.min(Math.max(0, due() - Date.now()), 86_400_000));
    }
    function check() {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      if (expiresAt && Date.now() >= expiresAt) expire(expiresAt);
      if (Date.now() >= due()) {
        asked.current = Date.now();
        router.refresh();
      }
      schedule();
    }
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [router, expiresAt, expire]);
  return null;
}

/** SUI has no Home listing. Its official circulation uses the same atomic units as a listed coin. */
function useListedSupply(coinType: string, decimals: number, market: ListedMarket["homeMarket"], circulation?: SuiCirculation | null) {
  const [expired, expire] = useState<number>();
  if (coinType !== SUI_COIN_TYPE || circulation === undefined) return { supply: market.supply, refresh: null };
  const supply = circulation && expired !== circulation.expiresAt ? { atoms: circulation.atoms, decimals } : null;
  const refresh = <ClientOnly><RefreshCirculation expiresAt={circulation?.expiresAt} expire={expire} /></ClientOnly>;
  return { supply, refresh };
}

/** A listed coin's venue mark, for the two quotes Blast draws itself, or the quote's own picture. */
const quoteKeyOf = ({ coinType }: PoolQuote) => coinType === SUI_COIN_TYPE ? "sui" : coinType === USDC_COIN_TYPE ? "usdc" : coinType;

/** The marks beside a listed coin's name. The page's own post-quantum note leads Home's and the catalog's. */
function ListedMarks({ coinType, name, homeMarket, postQuantum }: Readonly<{ coinType: string; name: string; homeMarket: ListedMarket["homeMarket"]; postQuantum?: string }>) {
  const marks = coinMarks(coinType, homeMarket.verifiedTeam);
  return <CoinIdentityMarks coinName={name} verified={marks.verified} community={marks.verifiedCommunity} postQuantum={postQuantum ?? homeMarket.postQuantum ?? marks.postQuantum} />;
}

export function LegacyCoinScreen({ coinType, name, symbol, logoUrl, chart, chartLoading, decimals, poolKey, poolKeys = [poolKey], quote = suiPoolQuote(), trade, legacy = true, major = false, suiCirculation, postQuantum, dev = null }: Readonly<{
  coinType: string; name: string; symbol: string; logoUrl: string; chart: ReactNode; chartLoading?: ReactNode; decimals: number;
  poolKey: VenuePoolKey; poolKeys?: readonly VenuePoolKey[]; quote?: PoolQuote; trade: ReactNode; legacy?: boolean; major?: boolean; suiCirculation?: SuiCirculation | null; postQuantum?: string; dev?: string | null;
}>) {
  const graduated = legacy && !major;
  const venue = major ? undefined : poolKey.split(":")[0];
  const units = {
    coinType, symbol, iconUrl: logoUrl, memeDecimals: decimals,
    quoteType: quote.coinType, quoteSymbol: quote.symbol, quoteDecimals: quote.decimals,
    quoteMark: <QuoteMark coinType={quote.coinType} coinKey={quoteKeyOf(quote)} symbol={quote.symbol} />,
  };
  const price = useChartPriceRead(poolKey);
  const { live, discovery, trades, cue } = useLegacyCoinActivity(coinType, poolKey, poolKeys, quote, major);
  const activity = usePoolActivity(coinType, symbol, { trades, units, dev });
  // Home lists every tracked pool coin, so its read gives the first volume, holders and FDV before a stats frame.
  const homeMarket = useHomeCoinMarket(major ? null : coinType, live.stats, { discovery, decimals });
  const { supply, refresh } = useListedSupply(coinType, decimals, homeMarket, suiCirculation);
  const promoted: PromotedCoin = { key: coinType, symbol, coinType, iconUrl: logoUrl, quoteType: quote.coinType, quoteSymbol: quote.symbol, listed: true, offHome: major };
  const link = coinLink(useBoughtName(promoted), coinPagePath(coinType));
  const mark = <ListedMarks coinType={coinType} name={name} homeMarket={homeMarket} postQuantum={postQuantum} />;
  const checkProps = { coinType, live, units: { symbol, decimals, iconUrl: logoUrl, circulating: supply?.atoms } };
  const { holderMap, ...tradeChecks } = legacyCheckSlots(graduated, checkProps, major);
  const inHeader = Boolean(chart);
  const listed = { untracked: !holderMap, homeMarket, major, venue };
  const meta: CoinHeaderMeta = {
    addresses: <PoolAddresses coinType={coinType} dev={dev} promoted={promoted} />,
    chips: <PoolChips coinType={coinType} venue={venue} graduated={graduated} launchedMs={homeMarket.launchPending ? undefined : homeMarket.launchedAt}
      links={poolCoinMetadata(discovery.market?.description).links}>
      {graduated && <LegacyCheckVerdict inHeader {...checkProps} />}
    </PoolChips>,
    status: <ServiceStatus mobile />,
    actions: <PoolCoinActions coin={{ coinType, symbol, name, iconUrl: logoUrl, quoteSymbol: quote.symbol, graduated }} units={units} read={price}
      follow={<FollowCoin coinType={coinType} symbol={symbol} quoteType={quote.coinType} />} />,
    promote: <CoinPromoteLink coin={promoted} />,
  };
  return <CoinOpenedAtProvider key={coinType}><CoinLink value={link}><div className={styles.page} data-legacy-coin="" data-coin-page="" data-keep-top-bar={trade == null ? "" : undefined} data-timed-page="coin">
    {refresh}
    <PageBack header />
    <TradeInspection key={coinType} coin={null} dev={null}><CoinPositionProvider>
    <div className={styles.layout} data-no-trade={trade == null || undefined}>
      <WalletTradesProvider key={coinType} deployer={null}>
        <CoinPriceCurrencyProvider quoteType={quote.coinType} quoteSymbol={quote.symbol}>
          <CoinSounds coinType={coinType} poolKey={poolKey} quoteDecimals={quote.decimals} />
          <div className={styles.market}>
            <ChartMarketCapSupply value={supply}>
              <PoolTerminal coin={{ key: coinType, coinType, iconUrl: logoUrl, symbol }} venue={venue} streamed={live.stats} streamJoining={live.joining}
                recentCoins={<RecentCoins coinType={coinType} quoteType={quote.coinType} iconUrl={logoUrl} symbol={symbol} />}
                identity={<CoinIdentityHeader coin={{ key: coinType, coinType, iconUrl: logoUrl, round: major }} name={name} symbol={symbol} status="" graduated={graduated} mark={mark} compact metadataInChart />}
                price={{ coinType: major ? null : coinType, quoteType: quote.coinType, units, read: price, tradeId: livePriceCursor(price),
                  facts: inHeader && <ListedHeaderFacts {...listed} coinType={coinType} read={price} />,
                  showCurrency: false }}
                meta={meta} launchedMs={homeMarket.launchedAt} hour={homeMarket.hour}
                foot={<span className={styles.byline}><CatalogDev dev={dev} /><CoinTypeTag coinType={coinType} /></span>}
                chart={<SectionBoundary subject="chart" loading={chartLoading}>
                  <OwnTradeHistory value={false}><ChartTradeContext value={listedTradeSource(cue, quote, poolKey)}><ChartCoin value={coinType}>{chart}</ChartCoin></ChartTradeContext></OwnTradeHistory>
                </SectionBoundary>}
                overview={<LegacyOverview {...listed} inHeader={inHeader} />}
                activity={<>
                  <LegacyPhoneChecks show={graduated} {...checkProps} />
                  <CoinTradingActivity key={coinType} {...activity} {...(holderMap ? { holderMap } : NO_HOLDERS)}
                    trades={<IndexedPoolTrades key={poolKeys.join()} trades={trades} units={units} cue={cue} />} />
                </>}
              />
            </ChartMarketCapSupply>
          </div>
        </CoinPriceCurrencyProvider>
      </WalletTradesProvider>
      {trade == null ? null : <CoinTradePlacement resumeWallet={graduated} sheet={TradeSheet} execution={<SectionBoundary subject="execution">{trade}</SectionBoundary>} symbol={symbol}
        {...tradeChecks} />}
      <LegacyMarketDetails promotions={<LiveCoinPromotions coin={promoted} />} market={discovery.market} decimals={decimals} symbol={symbol} name={name} />
    </div>
    </CoinPositionProvider></TradeInspection>
  </div></CoinLink></CoinOpenedAtProvider>;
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
      {...creatorRights(view)}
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
function TradingActivity({ page, coinType, symbol, iconUrl, decimals, expected, slots, slot, anchored, visit }: Readonly<{
  visit: ListVisit<ActivityTab>;
  coinType: string | null;
  symbol: string;
  iconUrl?: string | null;
  decimals: number | null;
  expected: ExpectedDeployment | null;
  page: CoinPage;
  slots: TerminalSlots;
  slot: (name: keyof TerminalSlots) => ReactNode;
  anchored: boolean;
}>) {
  return <CoinTradingActivity coin key={page.launchId + ":" + anchored} visit={visit} visitKey={anchored ? null : "coin-activity:" + page.launchId}
    holders={slot("holders")}
    holderMap={coinType ? { coinType, expected, units: { symbol, decimals, iconUrl }, dev: devWallet(page) } : undefined}
    holderSummary={coinType ? (open, holders) => <CoinVesting coinType={coinType} source={{ open, children: holders }} /> : undefined}
    vestings={coinType ? <CoinVesting coinType={coinType} source={{ symbol }} /> : null}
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

const NO_MARKS: CoinMarks = { verified: false };

/** A page without a chart keeps the app's top bar on a phone. One whose market is offline is not timed as opened. */
const launchPageState = (charted: boolean, marketOffline: boolean) =>
  ({ "data-keep-top-bar": charted ? undefined : "", "data-timing-state": marketOffline ? "pending" : undefined });

export function BondingCoinScreen({ page, details, creator = null, marks = NO_MARKS, slots, expected = null, activityAnchored = false }: Readonly<{
  page: CoinPage; details: LaunchPageDetails | null; marks?: CoinMarks; slots: CoinScreenSlots; expected?: ExpectedDeployment | null;
  creator?: PoolFeeSetup | null;
  /** `?activity=<position>` names a trade: the reader followed a link to it, so open where it is. */
  activityAnchored?: boolean;
}>) {
  const view = coinView(page);
  const visit = useListVisit<ActivityTab>();
  const { graduated, poolKey, marketKey, marketCatchingUp, marketOffline, showMarket, quoteType, showTheses, checkpoint } = coinPageMarket(page, view);
  const fees = <CoinCreatorFees setup={creator} launchId={page.launchId} view={view} details={details} expected={expected} />;
  const slot = (name: keyof TerminalSlots) => <SectionBoundary subject={name} loading={name === "chart" ? slots.chartLoading : undefined} key={`${page.launchId}:${name}`}>{slots[name]}</SectionBoundary>;
  const charted = showMarket && !marketOffline && slots.chart != null;
  const ticket = <CoinTradePlacement resumeWallet={graduated} sheet={TradeSheet} execution={slot("execution")} symbol={view.identity.symbol}
    verdict={<BondingCheckVerdict view={view} page={page} poolKey={poolKey} expected={expected} />}
    checks={<>
      <BondingChecks view={view} page={page} poolKey={poolKey} expected={expected} />
      {showMarket && fees}
    </>} />;
  return <CoinOpenedAtProvider key={page.launchId}><div className={styles.page} data-bonding-coin="" data-coin-page="" data-timed-page="coin" {...launchPageState(charted, marketOffline)}>
    <CoinPageHeader page={page} view={view} details={details} marks={marks} marketCatchingUp={marketCatchingUp} compact={charted} />
    <CurveSplitVisit>
    <BondPreview key={page.launchId}>
    <WalletTradesProvider key={page.launchId} deployer={view.coin?.dev ?? null}>
    <TradeInspection key={page.launchId} coin={view.identity.coinType} dev={view.coin?.dev ?? null}><CoinPositionProvider>
    <CoinPriceCurrencyProvider quoteType={quoteType} quoteSymbol={view.identity.quoteSymbol}>
      <div className={styles.layout} data-graduated={graduated || undefined} data-market-offline={marketOffline || undefined} data-no-market={!showMarket || undefined}>
        {showMarket ? (
          <CoinMarket key={marketKey} creator={creator} snapshot={view} page={page} details={details} poolKey={poolKey} checkpoint={checkpoint} expected={expected}
            identity={<Identity page={page} view={view} details={details} marks={marks} compact />}
            chart={charted ? slot("chart") : null}
            activity={marketOffline ? null : <TradingActivity visit={visit} page={page} coinType={view.identity.coinType} symbol={view.identity.symbol} iconUrl={view.identity.iconUrl} decimals={view.memeDecimals} expected={expected} slots={slots} slot={slot} anchored={activityAnchored} />}
          >{ticket}</CoinMarket>
        ) : ticket}
        <div className={styles.details} id="coin-details" tabIndex={-1}>
          <CoinDetails expected={expected} key={page.launchId} launchId={page.launchId} poolFees={creator} view={view} graduated={graduated} details={details} />
          {showTheses && <Disclosure title="Theses">{slot("theses")}</Disclosure>}
          {!showMarket && fees}
          <LaunchPromotions page={page} view={view} details={details} />
        </div>
      </div>
    </CoinPriceCurrencyProvider>
    </CoinPositionProvider></TradeInspection>
    </WalletTradesProvider>
    </BondPreview>
    </CurveSplitVisit>
  </div></CoinOpenedAtProvider>;
}

/** Scoped to the launch, including the portal that hosts the ticket. The bar checks the preview against the live reserve before the ticket can show it. */
function BondPreview({ children }: Readonly<{ children: ReactNode }>) {
  const { Publish, Confirm, Preview, Validated } = bondPreviewContexts;
  const { value, setValue, checked, setChecked } = useBondPreviewState();
  return <Publish value={setValue}><Confirm value={setChecked}>
    <Preview value={value}><Validated value={checked === value ? checked : null}>{children}</Validated></Preview>
  </Confirm></Publish>;
}
