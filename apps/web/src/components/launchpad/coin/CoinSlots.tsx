import { Suspense, use, type ComponentProps, type ReactNode } from "react";
import { curvePrice, formatPrice } from "@interest-protocol/blast-sdk/launchpad";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";

import { CoinHoldersTape } from "#web/components/social/bonding/CoinHoldersTape.tsx";

import type { TerminalSlots } from "../LaunchpadTerminal";
import { CoinExecution, type CoinActionSlots } from "./CoinExecution";
import { coinIdentity, describeReason, pageLifecycle, sectionData, venueRoute } from "./coin-view";
import { CoinActivity, TradeListSkeleton, type ActivitySource } from "../activity/LaunchpadActivity";
import type { PageOutcome } from "../activity/activity-model";
import type { TransactionExplorer } from "../activity/ActivityView";
import { CoinChart, CompactChartLoading } from "../chart/CoinChart";
import type { ChartSnapshot, ChartSource } from "../chart/chart-client";
import { DEFAULT_CHART_CONTROLS, type ChartControls } from "../chart/chart-model";
import { DataState } from "../primitives/DataState";

export type { BidSlotContext, CoinActionSlots, MigrationSlotContext, TradeSlotContext } from "./CoinExecution";

/**
 * Market data as the browser reaches it: through this app's
 * `/api/launchpad/market` routes, for the deployment the page serves. It
 * never names blast-infra's origin: the browser does not talk to blast-infra.
 */
export type BrowserMarket = Readonly<{ expected: ExpectedDeployment | null }>;

/** What the Activity destination needs beyond the page: the configured explorer and a durable link's record. */
export type ActivityOptions = Readonly<{ explorer: TransactionExplorer | null; anchor: string | null }>;

type ChartEntry = Readonly<{ controls: ChartControls; snapshot: ChartSnapshot }>;

/** The page request's own choices for its slots; each defaults when absent. */
export type CoinSlotOptions = Readonly<{
  chartControls?: ChartControls;
  initialChart?: Promise<ChartEntry | undefined>;
  holderNode?: Pick<SigningChainConfig, "network" | "baseUrl"> | null;
  initialActivity?: Promise<PageOutcome<ActivityRow> | undefined>;
  compact?: boolean;
  quoteLabel?: string;
  activity?: ActivityOptions;
  /** Renders a confirmed launch's Theses; the page supplies its posting policy. */
  theses?: ThesesSlot;
}>;

/** A confirmed launch's Theses destination, from its launch ID and ticker (null when unknown). */
export type ThesesSlot = (launch: Readonly<{ launchId: string; symbol: string | null }>) => ReactNode;

/**
 * The Theses destination: the launch's public posts, which the browser reads
 * from this app (social records joined to the launch's canonical identity),
 * and the post form where posting is configured. Without a confirmed launch
 * it is Unavailable.
 */
function thesesSlot(page: CoinPage, theses: ThesesSlot) {
  if (!page.confirmed) {
    return (
      <DataState state={{ status: "unavailable", reason: "neither blast-infra nor the node confirms this launch" }} subject="thesis" recovery="">
        {() => null}
      </DataState>
    );
  }
  const { coinType, symbol } = coinIdentity(page);
  return theses({ launchId: page.launchId, symbol: coinType ? symbol : null });
}

/** Where the browser reads the launch's activity, or why it cannot. */
function activitySource(page: CoinPage, market: BrowserMarket | null, options: ActivityOptions, quoteLabel?: string): ActivitySource | string {
  if (!market) return "this app's blast-infra connection is not configured";
  if (!page.confirmed) return "neither blast-infra nor the node confirms this launch";
  const identity = coinIdentity(page);
  return {
    launchId: page.launchId,
    expected: market.expected,
    units: {
      symbol: identity.symbol,
      memeDecimals: identity.memeDecimals,
      coinType: identity.coinType,
      iconUrl: identity.iconUrl,
      quoteSymbol: quoteLabel || identity.quoteSymbol,
      quoteDecimals: identity.quoteDecimals,
      quoteType: identity.quoteType,
    },
    explorer: options.explorer,
    anchor: options.anchor,
    livePools: marketPools(page),
    publicStartMs: Number(sectionData(page.curve)?.launch.publicStartMs ?? NaN),
  };
}

/** The pools the chart streams, so the Activity list shares its subscription: the curve, and the venue pool after migration. */
function marketPools(page: CoinPage): string[] {
  const venuePoolKey = venueRoute(page)?.poolKey ?? null;
  return [`blast_curve:${page.launchId}`, ...(venuePoolKey && MIGRATOR_POOL_KEY.test(venuePoolKey) ? [venuePoolKey] : [])];
}

/**
 * The Activity destination: the launch's classified activity (the venue
 * pool's swaps after migration included) and the curve's windowed flow,
 * which the browser reads through
 * this app's market routes. Without blast-infra or a confirmed launch it is
 * Unavailable, never empty.
 */
function activitySlot(page: CoinPage, market: BrowserMarket | null, options: ActivityOptions, quoteLabel?: string, compact?: boolean, initialActivity?: CoinSlotOptions["initialActivity"]) {
  const source = activitySource(page, market, options, quoteLabel);
  if (typeof source !== "string") return <CoinActivitySlot source={source} compact={compact} initialActivity={initialActivity} />;
  return (
    <DataState state={{ status: "unavailable", reason: source }} subject="launch activity" recovery="">
      {() => null}
    </DataState>
  );
}

type ActivityProps = Pick<ComponentProps<typeof CoinActivity>, "source" | "compact">;

function CoinActivitySlot({ source, compact, initialActivity }: ActivityProps & Pick<CoinSlotOptions, "initialActivity">) {
  return <Suspense fallback={<TradeListSkeleton />}><CoinActivityWithSeed source={source} compact={compact} seed={initialActivity} /></Suspense>;
}

function CoinActivityWithSeed({ seed, ...props }: ActivityProps & { seed: CoinSlotOptions["initialActivity"] }) {
  return <CoinActivity {...props} initialActivity={seed ? use(seed) : undefined} />;
}

/** Accounts include a holder’s cost and thesis. The native snapshot pages individual wallets. */
function CoinHoldersSlot({ page, market, initialActivity, holderNode }: Readonly<{ page: CoinPage; market: BrowserMarket | null }> & Pick<CoinSlotOptions, "initialActivity" | "holderNode">) {
  const { coinType, memeDecimals, symbol } = coinIdentity(page);
  // Still gated on a confirmed launch, as the native snapshot was: an empty read of a coin nobody
  // has confirmed exists would draw "Nobody holds it yet", which is a claim about a coin rather
  // than an answer about its holders.
  if (page.confirmed && coinType) {
    const supply = sectionData(page.coin)?.supply.toString() ?? sectionData(page.curve)?.launch.economics.inputs.currencySupply?.toString() ?? null;
    const { dev, launcher } = sectionData(page.coin) ?? {};
    return <CoinHoldersTape key={coinType} coinType={coinType} source={market && {
      launchId: page.launchId, expected: market.expected, initialActivity, symbol, supply, decimals: memeDecimals ?? undefined,
      dev: dev ? { address: dev, symbol, node: holderNode } : undefined,
      launcher: launcher && launcher !== dev ? { address: launcher, symbol, node: holderNode } : undefined,
    }} />;
  }
  const reason = page.confirmed ? describeReason("coin type unknown") : "neither blast-infra nor the node confirms this launch";
  return (
    <DataState state={{ status: "unavailable", reason }} subject="holders" recovery="">
      {() => null}
    </DataState>
  );
}

/** Where the browser reads the coin's chart, or why it cannot. */
function chartSource(page: CoinPage, market: BrowserMarket | null): (ChartSource & { coinType: string }) | string {
  if (!market) return "this app's blast-infra connection is not configured";
  if (!page.confirmed) return "neither blast-infra nor the node confirms this launch";
  const identity = coinIdentity(page);
  if (!identity.coinType) return describeReason("coin type unknown");
  const curve = sectionData(page.curve);
  const virtualQuote = curve?.launch.economics.inputs.virtualQuote;
  const opening = curve?.economics && virtualQuote != null
    ? curvePrice({ virtualQuote, realQuoteReserve: 0n, memeReserve: curve.economics.curveMeme })
    : null;
  const curvePoolKey = `blast_curve:${page.launchId}`;
  // The committed migration, as the curve's summary records it: the marker and the venue pool it opened.
  const route = venueRoute(page);
  const migration = route?.migration ?? null;
  const venuePoolKey = route?.poolKey ?? null;
  return {
    coinType: identity.coinType,
    expected: market.expected,
    curvePoolKey,
    venuePoolKey,
    migration: migration && { cursor: migration.cursor, timestampMs: migration.timestampMs, curvePoolKey, venuePoolKey: migration.poolKey },
    symbol: identity.symbol,
    quoteSymbol: identity.quoteSymbol,
    quoteType: identity.quoteType,
    launchAt: curve?.launch.createdAtMs,
    opening: curve && opening ? { timestampMs: curve.launch.createdAtMs, price: formatPrice(opening) } : undefined,
    memeDecimals: identity.memeDecimals,
    quoteDecimals: identity.quoteDecimals,
  };
}

/**
 * The chart slot: each source pool's own candles, which the browser reads
 * through this app's market routes, around the committed migration. Without
 * blast-infra, a confirmed launch or a known coin type, it is Unavailable.
 */
export function coinChartOptions(page: CoinPage, market: BrowserMarket | null, controls: ChartControls) {
  const source = chartSource(page, market);
  if (typeof source === "string") return source;
  const { coinType, ...chart } = source;
  const graduated = pageLifecycle(page) === "migrated" || page.source.kind === "venue" || chart.migration !== null;
  const livePreset = graduated
    ? chart.venuePoolKey !== null && MIGRATOR_POOL_KEY.test(chart.venuePoolKey)
    : page.source.kind === "curve";
  const initialControls: ChartControls = controls.range === "live" && !livePreset
    ? graduated ? { interval: "15m", range: "24h" } : DEFAULT_CHART_CONTROLS
    : controls;
  return { coinType, source: chart, livePreset, initialControls };
}

function CoinChartSlot({ page, market, controls, compact, initialSnapshot }: Readonly<{
  page: CoinPage;
  market: BrowserMarket | null;
  controls: ChartControls;
  compact?: boolean;
  initialSnapshot?: CoinSlotOptions["initialChart"];
}>) {
  const chart = coinChartOptions(page, market, controls);
  if (typeof chart !== "string") {
    // Keep the chart mounted when a refresh of the same coin omits the seed.
    return <Suspense fallback={<CompactChartLoading controls={chart.initialControls} />}>
      <CoinChartWithSeed {...chart} compact={compact} seed={initialSnapshot} />
    </Suspense>;
  }
  return (
    <DataState state={{ status: "unavailable", reason: chart }} subject="price chart" recovery="">
      {() => null}
    </DataState>
  );
}

function CoinChartWithSeed({ seed, ...props }: Omit<ComponentProps<typeof CoinChart>, "initialSnapshot"> & { seed: CoinSlotOptions["initialChart"] }) {
  const entry = seed ? use(seed) : undefined;
  return <CoinChart key={props.coinType} {...props} initialControls={entry?.controls ?? props.initialControls} initialSnapshot={entry?.snapshot} />;
}

/** The social coin screen owns its header, overview and navigation. Passing those
 * terminal slots here would serialize their unused trees and load their client code. */
export function coinScreenSlots(
  page: CoinPage,
  actions: CoinActionSlots | undefined,
  market: BrowserMarket | null,
  options: CoinSlotOptions & { theses: ThesesSlot },
): TerminalSlots {
  const chartControls = options.chartControls ?? DEFAULT_CHART_CONTROLS;
  const activity = options.activity ?? { explorer: null, anchor: null };
  return {
    discovery: null,
    market: null,
    overview: null,
    chart: <CoinChartSlot page={page} market={market} controls={chartControls} compact={options.compact} initialSnapshot={options.initialChart} />,
    theses: thesesSlot(page, options.theses),
    activity: activitySlot(page, market, activity, options.quoteLabel, options.compact, options.initialActivity),
    holders: <CoinHoldersSlot page={page} market={market} holderNode={options.holderNode} initialActivity={activity.anchor ? undefined : options.initialActivity} />,
    execution: <CoinExecution page={page} actions={actions} market={market} />,
  };
}
