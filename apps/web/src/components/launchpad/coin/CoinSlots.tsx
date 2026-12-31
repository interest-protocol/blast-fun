import { Suspense, use, type ComponentProps, type ReactNode } from "react";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";

import { CoinHoldersTape } from "#web/components/social/bonding/CoinHoldersTape.tsx";

import type { TerminalSlots } from "../LaunchpadTerminal";
import { CoinExecution, type CoinActionSlots } from "./CoinExecution";
import { coinChartOptions, type BrowserMarket } from "./coin-chart-options";
import { coinIdentity, describeReason, sectionData, venueRoute } from "./coin-view";
import { CoinActivity, TradeListSkeleton, type ActivitySource } from "../activity/LaunchpadActivity";
import type { PageOutcome } from "../activity/activity-model";
import type { TransactionExplorer } from "../activity/ActivityView";
import { CoinChart, CompactChartLoading } from "../chart/CoinChart";
import type { ChartSnapshot } from "../chart/chart-client";
import { DEFAULT_CHART_CONTROLS, type ChartControls } from "../chart/chart-model";
import { DataState } from "../primitives/DataState";

export type { BidSlotContext, CoinActionSlots, MigrationSlotContext, TradeSlotContext } from "./CoinExecution";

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
  /** Renders a confirmed launch's Theses. */
  theses?: ThesesSlot;
}>;

/** A confirmed launch's Theses destination, from its launch ID, its coin and ticker. */
export type ThesesSlot = (launch: Readonly<{ launchId: string; coinType: string; symbol: string; dev: string | null }>) => ReactNode;

/** The Theses destination: the coin's one thesis box and list. Without a confirmed launch and its coin it is Unavailable. */
function thesesSlot(page: CoinPage, theses: ThesesSlot) {
  const { coinType, symbol } = coinIdentity(page);
  if (!page.confirmed || !coinType) {
    return (
      <DataState state={{ status: "unavailable", reason: "neither live data nor the node confirms this launch" }} subject="thesis" recovery="">
        {() => null}
      </DataState>
    );
  }
  return theses({ launchId: page.launchId, coinType, symbol, dev: sectionData(page.coin)?.dev ?? null });
}

/** Where the browser reads the launch's activity, or why it cannot. */
function activitySource(page: CoinPage, market: BrowserMarket | null, options: ActivityOptions, quoteLabel?: string): ActivitySource | string {
  if (!market) return "this app's live data connection is not configured";
  if (!page.confirmed) return "neither live data nor the node confirms this launch";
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
    const supply = (sectionData(page.coin) ?? sectionData(page.curve)?.launch.economics)?.supply?.toString() ?? null;
    const { dev, launcher } = sectionData(page.coin) ?? {};
    return <CoinHoldersTape key={coinType} coinType={coinType} source={market && {
      launchId: page.launchId, expected: market.expected, initialActivity, symbol, supply, decimals: memeDecimals ?? undefined,
      dev: dev ? { address: dev, symbol, node: holderNode } : undefined,
      launcher: launcher && launcher !== dev ? { address: launcher, symbol, node: holderNode } : undefined,
    }} />;
  }
  const reason = page.confirmed ? describeReason("coin type unknown") : "neither live data nor the node confirms this launch";
  return (
    <DataState state={{ status: "unavailable", reason }} subject="holders" recovery="">
      {() => null}
    </DataState>
  );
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
  return <CoinChart key={props.coinType} {...props} requestedControls={props.initialControls} initialControls={entry?.controls ?? props.initialControls} initialSnapshot={entry?.snapshot} />;
}

/** `chartLoading` holds the chart's room until its slot streams in, so nothing under it moves. */
export type CoinScreenSlots = TerminalSlots & Readonly<{ chartLoading?: ReactNode }>;

/** The social coin screen owns its header, overview and navigation. Passing those
 * terminal slots here would serialize their unused trees and load their client code. */
export function coinScreenSlots(
  page: CoinPage,
  actions: CoinActionSlots | undefined,
  market: BrowserMarket | null,
  options: CoinSlotOptions & { theses: ThesesSlot },
): CoinScreenSlots {
  const chartControls = options.chartControls ?? DEFAULT_CHART_CONTROLS;
  const activity = options.activity ?? { explorer: null, anchor: null };
  return {
    discovery: null,
    market: null,
    overview: null,
    chart: <CoinChartSlot page={page} market={market} controls={chartControls} compact={options.compact} initialSnapshot={options.initialChart} />,
    chartLoading: typeof coinChartOptions(page, market, chartControls) === "string" ? undefined : <CompactChartLoading controls={chartControls} />,
    theses: thesesSlot(page, options.theses),
    activity: activitySlot(page, market, activity, options.quoteLabel, options.compact, options.initialActivity),
    holders: <CoinHoldersSlot page={page} market={market} holderNode={options.holderNode} initialActivity={activity.anchor ? undefined : options.initialActivity} />,
    execution: <CoinExecution page={page} actions={actions} market={market} />,
  };
}
