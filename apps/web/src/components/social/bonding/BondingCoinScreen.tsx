"use client";

import clsx from "clsx";
import { SkeletonBox, SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { RecentCoins } from "#web/components/social/recent-coins/RecentCoins.tsx";

import { CoinPromoteLink, LiveCoinPromotions } from "#web/components/social/promotions/LiveCoinPromotions.tsx";
import type { PromotedCoin } from "#web/components/social/promotions/promoted-coin.ts";
import { useBoughtName } from "#web/components/social/coin-names/use-coin-name.ts";
import { CoinLink } from "#web/components/blast-ui/blocks/coin/coin-link-context.ts";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { PoolFeeSkeleton } from "#web/components/blast-ui/blocks/coin/PoolFeeSkeleton.tsx";
import { CoinProjectLinks } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";

import { claimCue, detailCoins, playCoinCue } from "#web/components/blast-ui/coin-motion.ts";
import { WalletTradesProvider } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinMarks, countsHolders, suiPoolQuote, type CoinMarks, type PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { checkStatsOf, holderReadOf, newestHolders, type CheckDev, type CheckSource } from "./coin-checks.ts";
import { useCheckLinks, useCheckVerdict } from "./use-coin-checks.ts";
import { CheckVerdict } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import { fdvInQuote } from "@blast/core/modules/social/prices/valuation.ts";
import { atLeastPow10, exactAtoms, exactDecimal, exactText, multiplyExact, shortFloorExact } from "@blast/core/web/exact-amount.ts";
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
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { indexedHistoryCue, useIndexedPoolSolid } from "#web/components/social/coins/use-indexed-pool-solid.ts";
import { latestCoinTapeCue, useSharedCoinTape } from "#web/components/social/coins/use-shared-coin-tape.ts";
import { IndexedPoolTrades, useIndexedPoolTradeView } from "#web/components/social/coins/IndexedPoolTrades.tsx";

import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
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
import { PoolCoinLinks } from "./PoolCoinLinks.tsx";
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
import { formatAmountShort, raisedText } from "#web/components/launchpad/coin/coin-format.ts";
import { allocationRows, coinIdentity, coinMarketOffline, feeRouteLabel, pageLifecycle, sectionData, venueMarketCatchingUp, venueRoute } from "#web/components/launchpad/coin/coin-view.ts";
import { coinCreatorAddress, witnessVenue, type CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import type { LaunchPageDetails } from "@blast/core/modules/launchpad-coin/transfer.ts";
import type { LegacyCoinMarket } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";

import { BurnIcon, TelegramIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { useCurveRecovery } from "./use-curve-recovery.ts";
import { useCoinTrade } from "./use-coin-trade.ts";
import { CoinPositionProvider, CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { useHasWallet } from "../use-has-wallet.ts";
import type { PoolFeeSetup } from "./CoinPoolFeeSplit.tsx";
import { useCreatorWithdrawal } from "./creator-rewards.ts";
import { useDevProfile } from "./use-dev-profile.ts";
import { CoinFeeTotals, CreatorFees } from "./CreatorFees.tsx";
import { useTradedSince } from "#web/components/launchpad/trade-figures.ts";
import { ChartPriceLaunch, openingCurvePrice, priceInView, useChartPriceRead, useOwnTradeCheckpoint, type ChartPriceRead, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { ChartLastTrade } from "#web/components/launchpad/chart/ChartLastTrade.tsx";
import { CoinSounds } from "#web/components/launchpad/chart/CoinSounds.tsx";
import { ChartMarketCapSupply, type MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { GraduationLevel, graduationPrice, type Graduation } from "#web/components/charts/kline/key-levels.ts";
import { CoinHeaderFactRow } from "./coin-header-facts.tsx";
import { ChartTradeContext, type CoinTradeCue } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { BondSummary } from "#web/components/blast-ui/blocks/coin/BondSummary.tsx";
import { SellBurnTag } from "#web/components/blast-ui/blocks/coin/SellBurnTag.tsx";
import { burnFigures, burnTotal, sellBurn, supplyShare, type BurnFigures } from "#web/components/launchpad/coin/sell-burn.ts";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useLiveListening, useLiveScreen, useReportListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import type { HolderRead } from "#web/components/launchpad/coin/frame-evidence.ts";
import { statsAfterRead, useLiveCoin, type LiveCoin, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { CoinOpenedAtProvider } from "#web/components/presale-pages/coin-opened-at.tsx";
import { useCoinReturns, useConfirmedUsd } from "#web/components/social/prices/use-coin-returns.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { CoinVesting } from "./PoolVestingPanel.tsx";
import { usePoolActivity } from "./PoolActivity.tsx";
import { CoinTopTraders } from "./CoinTopTraders.tsx";
import { useListVisit, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import { CoinTradePlacement, CoinTerminal, useNarrowCoin } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { rowFacts } from "./coin-market-facts.ts";
import { useCoinLinks } from "./coin-linked-holders.ts";
import { bundleFact, linkedCheckState, withFewHolders, type LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { ChecksLoading, TradeLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import { ABSENT, type ActivityTab, ChecksPanel, CoinCover, CoinTradingActivity, Fact, MarketOverview, PressureBar } from "./CoinPageParts.tsx";
import { CoinIdentityHeader } from "./CoinHeaderParts.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { ChartCoin, OwnTradeHistory, type CoinReturns } from "#web/components/charts/kline/chart-coin.ts";
import { ListedHeaderFacts, MarketPrice, PoolTerminal, type PriceUnits, QuoteMark, useHeaderFactsShown, useHeaderMove, useHomeCoin, useHomeCoinMarket, useLegacyMarket } from "./coin-market.tsx";
import { listedFacts, type ListedMarket, livePriceCursor, marketFacts, rowFigures } from "./market-facts.ts";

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
  const progress = tick?.progress ?? (curve?.progressBps == null ? null : Math.min(100, Math.max(0, Number(curve.progressBps) / 100)));
  const counted = page.coin.provenance;
  const holders: HolderRead = { holders: coin?.stats.holders ?? null, checkpoint: counted?.checkpoint, atMs: counted?.timestampMs };
  return { identity, curve, coin, holders, fresh, quoteMark, amount, bondAmount, lifecycle, venue, inputs, economics, progress, pool, memeDecimals, quoteDecimals };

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
    mark={<><CoinIdentityMarks coinName={identity.name ?? identity.symbol} verified={marks.verified} community={marks.verifiedCommunity} postQuantum={details?.postQuantum ?? marks.postQuantum} />{compact && view.venue ? <DexIdentity venue={view.venue} iconOnly size={16} /> : null}<CoinSellBurnTag view={view} /></>}
    compact={compact}
    metadataInChart={compact}
    trailing={<LaunchPromoteLink page={page} view={view} details={details} />}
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

/** Before the dev in the header's address row, whose name and picture arrive late. */
function LaunchPromoteLink(props: LaunchHeaderProps) {
  const coin = promotedLaunch(props);
  return coin && <CoinPromoteLink coin={coin} />;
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

function priceUnits(view: View): PriceUnits | null {
  const { memeDecimals, quoteDecimals, quoteMark, identity } = view;
  return memeDecimals === null || quoteDecimals === null ? null : {
    coinType: identity.coinType, symbol: identity.symbol, memeDecimals, quoteDecimals, quoteSymbol: identity.quoteSymbol, quoteMark,
  };
}

/** The coin's supply in circulation (Home's curve supply), or null when the page has none. */
function circulatingSupply(view: View): MarketCapSupply | null {
  const atoms = view.economics?.supply;
  return !atoms || view.memeDecimals === null ? null : { atoms, decimals: view.memeDecimals };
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
  return <dl className={styles.stats}>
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
    {total !== null && <Fact label={total.projection ? "Burned (est. at graduation)" : "Burned"}><SupplyShare n={total.atoms} supply={supply} amount={amount} /></Fact>}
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
      defaults.isError && <p role="status">Fees couldn’t load <KitButton variant="text" onClick={() => void defaults.refetch()}>Try again</KitButton></p>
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

// Keep the chart, desktop checks and dock verdict on the same trade or gap repair.
const LiveCurveView = createContext<View | null>(null);

function CoinMarket({ snapshot, page, details, identity, chart, activity, poolKey, checkpoint, expected, creator, children }: Readonly<{
  children: ReactNode;
  creator: PoolFeeSetup | null;
  snapshot: View; page: CoinPage; details: LaunchPageDetails | null; identity: ReactNode; chart: ReactNode; activity: ReactNode; poolKey: string | null; checkpoint: number | null; expected: ExpectedDeployment | null;
}>) {
  const phone = usePhoneLayout();
  const { tick, lastTrade, receivedAt, liveOn, live, stats, graduated, lifecycle, view } =
    useMarketFigures(page, snapshot, poolKey, checkpoint, expected);
  const tradeId = tick?.showCue ? tick.trade.cursor : null;
  // The best known price at once; after the viewer's own trade, only one that includes it. A trade
  // newer than the page means the curve has left its opening price.
  const traded = useTradedSince(snapshot.identity.coinType, poolKey, checkpoint);
  const priceRead = useChartPriceRead(poolKey, null, page.launchId, openingCurvePrice(page, traded));
  const price = readWithPrice(priceRead);
  const units = priceUnits(view);
  const displayedFdv = useDisplayedFdv(view, price);
  const currency = useCoinPriceCurrency();
  const confirmed = useConfirmedUsd(snapshot.identity.coinType, units, currency, priceRead);
  const { changeBps, dayPeriod, day } = useHeaderMove(snapshot.identity.coinType, live.stats, units, price, confirmed, live.joining);
  const context = coinTradeSource(view, poolKey, lastTrade, receivedAt, !!chart);
  const recent = context && !chart && <ChartLastTrade placement="headline" />;
  const returns = useCoinReturns({ coinType: view.identity.coinType, decimals: units?.memeDecimals, enabled: !!chart, day, stats,
    live: confirmed, launchedMs: view.curve?.launch.createdAtMs });
  // While the quote rate is read the card would freeze a quote-coin snapshot; it waits for the rate.
  const sharePrice = useSharePrice(page.launchId, view, checkpoint, priceRead, poolKey !== null);
  const boughtName = useBoughtName(promotedLaunch({ page, view, details }));
  const share = shareInCurrency(currency, { page, view, details, price: sharePrice, boughtName });
  const risk = useCoinRisk(share, page, view, live, graduated, expected);
  const graduation = curveGraduation(graduated, lifecycle, view);
  const inHeader = useHeaderFactsShown(chart);
  return <LiveCurveView value={view}><CoinLink value={launchLink(boughtName, page.launchId, view.identity.coinType)}>
  <ChartPriceLaunch value={{ poolKey, launchId: page.launchId }}><ChartTradeContext value={context}><ChartMarketCapSupply value={circulatingSupply(view)}><GraduationLevel value={graduation}>
    <div className={styles.market} {...indexedMarketTiming(page, graduated)}>
      {liveOn ? <LifecycleRefresh initial={snapshot.lifecycle} lifecycle={lifecycle} /> : null}
      <CoinMarketCards displayedFdv={displayedFdv} graduated={graduated} view={view} tick={tick} tradeId={tradeId} stats={stats} streamed={live.stats} chart={chart} returns={returns} activity={<>
          {/* A phone has no side panel: the Checks sit above the activity tabs, read before the
              tape (Popular gap plan, item 3), and the creator's fees follow the tabs. */}
          {phone ? <BondingChecks view={view} page={page} poolKey={poolKey} expected={expected} />
            : view.identity.coinType && <SkeletonBox className={styles.phoneChecksPreview} />}
          {activity}
          {phone ? <CoinCreatorFees setup={creator} launchId={page.launchId} view={view} details={details} expected={expected} />
            : hasFees(view) && <SkeletonBox className={styles.phoneFeesPreview} />}
        </>}
        identity={identity} metadata={<CoinHeaderMetadata expected={expected} page={page} view={view} details={details}
          share={share} sharePending={currency?.reading} risk={risk} />}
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
  return { price, target: target == null ? null : raisedText(target, view.quoteDecimals, view.identity.quoteSymbol) };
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

const readWithPrice = (read: ChartPriceRead | null) => (read?.price != null ? read : null);

type ShareFacts = Readonly<{ page: CoinPage; view: View; details: LaunchPageDetails | null; price: ReturnType<typeof useSharePrice>; boughtName: string | null }>;

/** No card while the quote rate is read, and no dollars at a late rate. */
function shareInCurrency(currency: ReturnType<typeof useCoinPriceCurrency>, { page, view, details, price, boughtName }: ShareFacts) {
  if (currency?.reading) return null;
  return shareModel(page, view, details, price, currency?.late ? null : currency?.rate, boughtName);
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

function CoinHeaderMetadata({ page, view, details, expected, share, sharePending, risk }: Readonly<{
  page: CoinPage; view: View; details: LaunchPageDetails | null; expected: ExpectedDeployment | null; share?: CoinShareModel | null; sharePending?: boolean; risk?: CoinRiskModel | null;
}>) {
  const narrow = useNarrowCoin();
  const { callsign, assigned, paid, separate } = useCreatorCredit(page, view, details, expected);
  const status = statusLabel(view.lifecycle, page.confirmed);
  return <>{status !== "Bonding" && <span className={styles.stage}>{status}</span>}
    <span className={styles.addresses}>
      {view.identity.coinType && <CoinAddress coinType={view.identity.coinType} />}
      <LaunchPromoteLink page={page} view={view} details={details} />
      <CreatorByline page={page} view={view} handle={paid && !separate ? assigned : undefined} />
      {paid && assigned && (separate || callsign) && <KitButtonLink href={`https://x.com/${encodeURIComponent(assigned)}`}
        aria-label={`X fee recipient at launch @${assigned}`} title="Fee recipient at launch" prefetch={false}
        rel="noopener noreferrer" size="xs" target="_blank" variant="text"><XLogo />Fees @{assigned}</KitButtonLink>}
    </span>
    <CoinProjectLinks links={details?.links ?? []} share={share} sharePending={sharePending} risk={risk}
      follow={view.identity.coinType && <FollowCoin coinType={view.identity.coinType} symbol={view.identity.symbol} quoteType={view.identity.quoteType} />} />
    {narrow && callsign && <span className={styles.projectActions}><PostFollow key={callsign} callsign={callsign} persistent /></span>}
  </>;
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

/** Promote waits for its offer here, so it goes last. The date and Promote wait for the dev's profile, and Promote for the date: what is shown stays where it is. */
function PoolMetadata({ coinType, graduated, promote, dev, links, createdAt, pending }: Readonly<{
  coinType: string; graduated: boolean; promote: ReactNode; dev: string | null; links: ReactNode; createdAt: number | null | undefined; pending: boolean;
}>) {
  const naming = useDevProfile(dev) === undefined;
  const dateWaits = createdAt == null ? pending : naming;
  return <>
    {graduated && <span className={styles.stage}>Graduated</span>}
    <span className={styles.addresses}>
      <CoinAddress coinType={coinType} />
      <CatalogDev dev={dev} />
      <span className={styles.headerExtra}>
        {createdAt != null && !dateWaits && <span className={styles.createdDate}>Created <DateStamp at={createdAt} label="creation date" /></span>}
        {dateWaits && <span className={styles.createdDate} aria-hidden="true"><SkeletonText>Created 13 Aug ’25</SkeletonText></span>}
      </span>
      {!naming && !dateWaits && promote}
    </span>
    {links}
  </>;
}

/** The chart comes first at every width, the price row as its head; without a chart the price row stands alone. */
function CoinMarketCards({ returns, displayedFdv, graduated, view, tick, tradeId, stats, streamed, identity, metadata, chart, activity, price, foot }: Readonly<{
  returns: CoinReturns; displayedFdv: string | null; graduated: boolean; view: View; tick: ReturnType<typeof useCoinTrade>["tick"]; tradeId: string | null; stats: LiveCoinStats | null;
  streamed: LiveCoinStats | null; identity: ReactNode; metadata: ReactNode; chart: ReactNode; activity: ReactNode; price: ReactNode; foot: ReactNode;
}>) {
  const phone = usePhoneLayout();
  const pressure = <>
    <CoinPositionSlot preview={!phone} />
    {chart && <CoinPressure view={view} streamed={streamed} />}
  </>;
  // The header over a chart carries volume and holders (`CoinHeaderFacts`), except on a tablet; the row under the chart hides them there.
  const inHeader = useHeaderFactsShown(chart);
  const overview = graduated
    ? <><GraduatedMarketOverview displayedFdv={displayedFdv} view={view} tick={tick} tradeId={tradeId} stats={stats} streamed={streamed} inHeader={inHeader} />{pressure}</>
    : view.curve && view.inputs ? <section className={styles.curveMetrics} aria-label="Launch progress">
        <div className={styles.marketStats}><ProgressFacts displayedFdv={displayedFdv} view={view} tradeId={tradeId} streamed={streamed} inHeader={inHeader} /></div>
        {pressure}
        <div className={styles.progressCard}><RaiseProgress view={view} tradeId={tradeId} /></div>
      </section> : pressure;
  if (!chart) return <>{price}{overview}{activity}</>;
  return <CoinTerminal identity={identity} metadata={metadata} price={price} foot={foot}
    recentCoins={<RecentCoins coinType={view.identity.coinType} quoteType={view.identity.quoteType} symbol={view.identity.symbol} iconUrl={view.identity.iconUrl} />}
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

/** What the page's own read can say about the coin's pool, for the cells Home has not answered yet. */
function poolFacts(view: View): Readonly<{ exists: boolean; dayVolumeUsd: string | null }> {
  return { exists: view.pool !== null && view.pool !== undefined, dayVolumeUsd: view.coin?.stats.day.volumeUsd ?? null };
}

/** The window's pressure, read from the row the facts above it already paid for. */
function CoinPressure({ view, streamed }: Readonly<{ view: View; streamed: LiveCoinStats | null }>) {
  const market = useHomeCoinMarket(view.identity.coinType, streamed);
  return <PressureBar pressure={market.pressure} />;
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

/** The risk level beside Buy, from the card's own source; it starts the card's linked-wallets read (`useCheckVerdict`). */
function BondingCheckVerdict({ view, page, poolKey, expected }: Readonly<{
  view: View; page: CoinPage; poolKey: string | null; expected: ExpectedDeployment | null;
}>) {
  const { source, fallback, loading } = useBondingCheckSource(view, page, poolKey, expected);
  const { verdict, ...linked } = useCheckVerdict(source, loading, view.identity.coinType ?? "", expected, devWallet(page), fallback);
  return <CheckVerdict verdict={verdict} linked={{ ...linked, units: { symbol: view.identity.symbol, decimals: view.memeDecimals, iconUrl: view.identity.iconUrl } }} />;
}

/**
 * The share sheet's risk check: the Checks panel's figures and level with the header's holders and
 * Tokenomics' burn. It makes the panel's own linked-wallets read, once and without polling, so a
 * card shared before the panel is on screen still counts Bundle.
 */
function useCoinRisk(share: CoinShareModel | null, page: CoinPage, view: View, { stats: streamed, devHealth }: LiveCoin, graduated: boolean, expected: ExpectedDeployment | null): CoinRiskModel | null {
  const { coin, stats: checked, statsRetry } = useHomeCoin(view.identity.coinType, streamed);
  const dev = useCheckDev(page);
  const holders = usePageHolders(view, streamed);
  const read = useCoinLinks(view.identity.coinType ?? "", expected, Boolean(view.identity.coinType), null, false, false);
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

function LegacyOverview({ inHeader, ...listed }: ListedMarket & Readonly<{ inHeader: boolean }>) {
  const phone = usePhoneLayout();
  const { homeMarket, venue } = listed;
  const facts = listedFacts(listed);
  return <>
    <MarketOverview facts={venue ? [...facts, { label: "DEX", value: <DexIdentity venue={venue} iconOnly size={18} /> }] : facts} inHeader={inHeader} timing={homeMarket} />
    <CoinPositionSlot preview={!phone} />
    {homeMarket.pressure && <PressureBar pressure={homeMarket.pressure} />}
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

function LegacyCheckVerdict({ coinType, live, units }: LegacyCheckProps) {
  const { source, loading } = useLegacyCheckSource(coinType, live);
  const { verdict, ...linked } = useCheckVerdict(source, loading, coinType, null, null);
  return <CheckVerdict verdict={verdict} linked={{ ...linked, units }} />;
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

export function LegacyCoinScreen({ coinType, name, symbol, logoUrl, chart, chartLoading, decimals, poolKey, poolKeys = [poolKey], quote = suiPoolQuote(), trade, legacy = true, major = false, postQuantum, verifiedTeam, dev = null }: Readonly<{
  coinType: string; name: string; symbol: string; logoUrl: string; chart: ReactNode; chartLoading?: ReactNode; decimals: number;
  poolKey: VenuePoolKey; poolKeys?: readonly VenuePoolKey[]; quote?: PoolQuote; trade: ReactNode; legacy?: boolean; major?: boolean; postQuantum?: string; verifiedTeam?: boolean; dev?: string | null;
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
  // SUI's own page has no orders.
  const ordersExpected = useHasWallet() && !major;
  const { live, discovery, trades, cue } = useLegacyCoinActivity(coinType, poolKey, poolKeys, quote, major);
  const activity = usePoolActivity(coinType, symbol, { trades, units, dev });
  // Home lists every tracked pool coin, so its read gives the first volume, holders and FDV before a stats frame.
  const homeMarket = useHomeCoinMarket(major ? null : coinType, live.stats, { discovery, decimals });
  const promoted: PromotedCoin = { key: coinType, symbol, coinType, iconUrl: logoUrl, quoteType: quote.coinType, quoteSymbol: quote.symbol, listed: true, offHome: major };
  const link = coinLink(useBoughtName(promoted), coinPagePath(coinType));
  const metadata = <PoolMetadata coinType={coinType} graduated={graduated} promote={<CoinPromoteLink coin={promoted} />} dev={dev} createdAt={homeMarket.launchedAt} pending={homeMarket.launchPending}
    links={<PoolCoinLinks coin={{ coinType, symbol, name, iconUrl: logoUrl, quoteSymbol: quote.symbol, graduated }} units={units} read={price}
      follow={<FollowCoin coinType={coinType} symbol={symbol} quoteType={quote.coinType} />} />} />;
  const marks = coinMarks(coinType, verifiedTeam || homeMarket.verifiedTeam);
  const mark = <CoinIdentityMarks coinName={name} verified={marks.verified} community={marks.verifiedCommunity} postQuantum={postQuantum ?? homeMarket.postQuantum ?? marks.postQuantum} />;
  const checkProps = { coinType, live, units: { symbol, decimals, iconUrl: logoUrl, circulating: homeMarket.supply?.atoms } };
  const { holderMap, ...tradeChecks } = legacyCheckSlots(graduated, checkProps, major);
  const inHeader = useHeaderFactsShown(chart);
  const listed = { untracked: !holderMap, homeMarket, major, venue };
  return <CoinOpenedAtProvider key={coinType}><CoinLink value={link}><div className={styles.page} data-legacy-coin="" data-coin-page="" data-timed-page="coin">
    <PageBack header />
    <CoinPositionProvider ordersExpected={ordersExpected}>
    <div className={styles.layout} data-no-trade={trade == null || undefined}>
      <WalletTradesProvider key={coinType} deployer={null}>
        <CoinPriceCurrencyProvider quoteType={quote.coinType} quoteSymbol={quote.symbol}>
          <CoinSounds coinType={coinType} poolKey={poolKey} quoteDecimals={quote.decimals} />
          <div className={styles.market}>
            <ChartMarketCapSupply value={homeMarket.supply}>
              <PoolTerminal venue={venue} streamed={live.stats} streamJoining={live.joining}
                recentCoins={<RecentCoins coinType={coinType} quoteType={quote.coinType} iconUrl={logoUrl} symbol={symbol} />}
                identity={<CoinIdentityHeader coin={{ key: coinType, coinType, iconUrl: logoUrl, round: major }} name={name} symbol={symbol} status="" graduated={graduated} mark={mark} compact metadataInChart />}
                price={{ coinType: major ? null : coinType, quoteType: quote.coinType, units, read: price, tradeId: livePriceCursor(price),
                  facts: inHeader && <ListedHeaderFacts {...listed} tradeId={livePriceCursor(price)} />,
                  showCurrency: false }}
                metadata={metadata} launchedMs={homeMarket.launchedAt} hour={homeMarket.hour}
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
      {trade == null ? null : <CoinTradePlacement resumeWallet={graduated} sheet={TradeSheet} execution={<SectionBoundary subject="execution" loading={<TradeLoading />}>{trade}</SectionBoundary>} symbol={symbol}
        {...tradeChecks} />}
      <LegacyMarketDetails promotions={<LiveCoinPromotions coin={promoted} />} market={discovery.market} decimals={decimals} symbol={symbol} name={name} />
    </div>
    </CoinPositionProvider>
  </div></CoinLink></CoinOpenedAtProvider>;
}

const hasFees = ({ fresh, curve }: View) => Boolean(fresh || curve);

function CoinCreatorFees({ launchId, view, details, expected, setup }: Readonly<{
  setup: PoolFeeSetup | null;
  launchId: string; view: View; details: LaunchPageDetails | null; expected: ExpectedDeployment | null;
}>) {
  const { fresh, identity, memeDecimals, quoteDecimals } = view;
  if (!hasFees(view)) return null;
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

/** The coin's details under its market. `theses`, `fees`: here only when nothing above shows them. */
function BelowMarket({ page, view, details, expected, creator, graduated, theses, fees }: Readonly<{
  page: CoinPage; view: View; details: LaunchPageDetails | null; expected: ExpectedDeployment | null; creator: PoolFeeSetup | null;
  graduated: boolean; theses: ReactNode; fees: ReactNode;
}>) {
  return <div className={styles.details} id="coin-details" tabIndex={-1}>
    <CoinDetails expected={expected} key={page.launchId} launchId={page.launchId} poolFees={creator} view={view} graduated={graduated} details={details} />
    {theses && <Disclosure title="Theses">{theses}</Disclosure>}
    {fees}
    <LaunchPromotions page={page} view={view} details={details} />
  </div>;
}

const NO_MARKS: CoinMarks = { verified: false };

/** The chart and the ticket hold their own room until they stream in. A launch nobody could verify has a short reason for a ticket. */
function pageSlots(page: CoinPage, slots: CoinScreenSlots) {
  const loading: Partial<Record<keyof TerminalSlots, ReactNode>> = { chart: slots.chartLoading, execution: page.availability.kind === "unverified" ? undefined : <TradeLoading /> };
  const slot = (name: keyof TerminalSlots) => <SectionBoundary subject={name} loading={loading[name]} key={`${page.launchId}:${name}`}>{slots[name]}</SectionBoundary>;
  return slot;
}

const deployerOf = (view: View) => view.coin?.dev ?? null;

/** Without the coin's units there is no price line, and so no orders. */
const takesOrders = (view: View) => view.identity.coinType !== null && priceUnits(view) !== null;

export function BondingCoinScreen({ page, details, creator = null, marks = NO_MARKS, slots, expected = null, activityAnchored = false }: Readonly<{
  page: CoinPage; details: LaunchPageDetails | null; marks?: CoinMarks; slots: CoinScreenSlots; expected?: ExpectedDeployment | null;
  creator?: PoolFeeSetup | null;
  /** `?activity=<position>` names a trade: the reader followed a link to it, so open where it is. */
  activityAnchored?: boolean;
}>) {
  const view = coinView(page);
  const visit = useListVisit<ActivityTab>();
  const { graduated, poolKey, marketKey, marketCatchingUp, marketOffline, showMarket, quoteType, showTheses, checkpoint } = coinPageMarket(page, view);
  const ordersExpected = useHasWallet() && showMarket && takesOrders(view);
  const fees = <CoinCreatorFees setup={creator} launchId={page.launchId} view={view} details={details} expected={expected} />;
  const slot = pageSlots(page, slots);
  const charted = showMarket && !marketOffline && slots.chart != null;
  const ticket = <CoinTradePlacement resumeWallet={graduated} sheet={TradeSheet} execution={slot("execution")} symbol={view.identity.symbol}
    verdict={<BondingCheckVerdict view={view} page={page} poolKey={poolKey} expected={expected} />}
    checks={<>
      <BondingChecks view={view} page={page} poolKey={poolKey} expected={expected} />
      {showMarket && fees}
    </>} />;
  return <CoinOpenedAtProvider key={page.launchId}><div className={styles.page} data-bonding-coin="" data-coin-page="" data-timed-page="coin" data-timing-state={marketOffline ? "pending" : undefined}>
    <CoinPageHeader page={page} view={view} details={details} marks={marks} marketCatchingUp={marketCatchingUp} compact={charted} />
    <CurveSplitVisit>
    <BondPreview key={page.launchId}>
    <WalletTradesProvider key={page.launchId} deployer={deployerOf(view)}>
    <CoinPositionProvider ordersExpected={ordersExpected}>
    <CoinPriceCurrencyProvider quoteType={quoteType} quoteSymbol={view.identity.quoteSymbol}>
      <div className={styles.layout} data-graduated={graduated || undefined} data-market-offline={marketOffline || undefined} data-no-market={!showMarket || undefined}>
        {showMarket ? (
          <CoinMarket key={marketKey} creator={creator} snapshot={view} page={page} details={details} poolKey={poolKey} checkpoint={checkpoint} expected={expected}
            identity={<Identity page={page} view={view} details={details} marks={marks} compact />}
            chart={charted ? slot("chart") : null}
            activity={marketOffline ? null : <TradingActivity visit={visit} page={page} coinType={view.identity.coinType} symbol={view.identity.symbol} iconUrl={view.identity.iconUrl} decimals={view.memeDecimals} expected={expected} slots={slots} slot={slot} anchored={activityAnchored} />}
          >{ticket}</CoinMarket>
        ) : ticket}
        <BelowMarket page={page} view={view} details={details} expected={expected} creator={creator} graduated={graduated}
          theses={showTheses ? slot("theses") : null} fees={showMarket ? null : fees} />
      </div>
    </CoinPriceCurrencyProvider>
    </CoinPositionProvider>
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
