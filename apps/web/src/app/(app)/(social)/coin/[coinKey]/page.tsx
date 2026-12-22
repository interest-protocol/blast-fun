import { CANDLE_PAGE } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { contextImproves } from "#web/components/launchpad/chart/chart-context.ts";
import { burstInterval } from "#web/components/launchpad/chart/chart-overview.ts";
import { currentChartSnapshot, sectionTrades, snapshotTrades } from "#web/components/launchpad/chart/chart-context-read.ts";
import { Suspense } from "react";
import { CoinLoading, CoinScreenBoundary, TradeBoundary } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import type { CoinPage as LaunchCoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { Metadata } from "next";
import { HydrationBoundary } from "@tanstack/react-query";
import { notFound, redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { pageRequestKind } from "#web/lib/web-security/page-cache.ts";
import { launchFlagsFor, type LaunchFlags } from "@blast/core/lib/launch-flags.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";

import { BondingCoinScreen, LegacyCoinScreen } from "#web/components/social/bonding/BondingCoinScreen.tsx";
import { CompactChartLoading } from "#web/components/launchpad/chart/CoinChart.tsx";
import { BuyKnownCoin } from "#web/components/social/coins/BuyKnownCoin.tsx";
import { PoolChart } from "#web/components/social/coins/PoolChartEntry.tsx";
import { type ChartControls, allChartInterval, CHART_CONTROLS_COOKIE, linkedInterval, DEFAULT_CHART_CONTROLS, parseChartControls, parseLiveChartControls, linkedRange, preferredChartControls, quietRange } from "#web/components/launchpad/chart/chart-model.ts";
import { CoinLive } from "#web/components/launchpad/coin/CoinLive.tsx";
import { LiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { coinIdentity, venueRoute } from "#web/components/launchpad/coin/coin-view.ts";
import { coinChartOptions, coinScreenSlots, type CoinActionSlots } from "#web/components/launchpad/coin/CoinSlots.tsx";
import { readActivityPage } from "#web/components/launchpad/activity/activity-client.ts";
import { listStart } from "#web/components/launchpad/activity/activity-feed.ts";
import { canWidenPool, readChartSnapshot, type ChartSnapshot } from "#web/components/launchpad/chart/chart-client.ts";
import { initialMarketDependencies, initialQuoteRate, wantsInitialMarket, withinMarketTimeout } from "#web/modules/launchpad-coin/initial-market.ts";
import { CoinMigrationSlot } from "#web/components/launchpad/migration/CoinMigrationSlot.tsx";
import { openingBidActions } from "#web/components/launchpad/opening/opening-slot.tsx";
import { CoinTradeExecution, GraduatedCoinTrade } from "#web/components/launchpad/trade/CoinTradeEntry.tsx";
import { coinTradeActions } from "#web/components/launchpad/trade/coin-trade-slot.tsx";
import { CoinThesesSlot } from "#web/components/launchpad/theses/CoinThesesSlot.tsx";
import { hasReleasedSigningDeployment, serverTradeAvailability, serverOpeningAvailability } from "#web/components/launchpad/trade/server-availability.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { refreshIntervalMs } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { parseCoinRouteKey, readCoinRoute } from "#web/modules/launchpad-coin/read.ts";
import { coinKeyForName } from "#web/lib/backend-api/coin-name.ts";
import { coinShareIdentity, coinShareMetadata } from "#web/modules/launchpad-coin/share.ts";
import { activityAnchor } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { FreshLaunch } from "@blast/core/modules/launchpad-coin/fresh-types.ts";
import type { CoinPageTransfer } from "@blast/core/modules/launchpad-coin/transfer.ts";
import { coreCoin, indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

// This server instance always targets the same configured market relay.
const activityFees = { retryAt: 0 };

type Params = Promise<{ coinKey: string }>;

/** `refreshIntervalMs` for a page whose sections all read cleanly. */
const HEALTHY_REFRESH_MS = 30_000;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * A durable activity link's record (`?activity=<checkpoint>:<tx>:<event>:<sub>`,
 * a launch activity row's position or a venue trade's cursor), or null when
 * the parameter is absent or not one position.
 */
function activityLink(launchId: string, value: string | string[] | undefined): string | null {
  if (typeof value !== "string") return null;
  try {
    return activityAnchor(launchId, value).position;
  } catch {
    return null;
  }
}

// A confirmed launch's Theses, with posting where this app names its deployment.
const THESES = ({ launchId, symbol }: Readonly<{ launchId: string; symbol: string | null }>) => (
  <CoinThesesSlot launchId={launchId} symbol={symbol} />
);

// Complete migration is public: any connected wallet may run it while the
// launch object is MigrationReady on a supported route, whatever the watcher does.
const MIGRATION_ACTIONS: CoinActionSlots = {
  migration: ({ launchId, route }) => <CoinMigrationSlot launchId={launchId} venue={route.venue} />,
};

async function resolveCoinPage(params: Params) {
  const raw = (await params).coinKey;
  // A bought name (`/coin/x69`) is looked up only when the param is not a key.
  const named = parseCoinRouteKey(raw) ? null : await coinKeyForName(raw);
  const key = parseCoinRouteKey(named ?? raw);
  return key ? readCoinRoute(key) : { kind: "not-found" } as const;
}

const missingMetadata: Metadata = { title: "Page not found", robots: { index: false, follow: false } };

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const resolved = await resolveCoinPage(params);
  if (resolved.kind === "not-found") return missingMetadata;
  if (resolved.kind === "presale") return { alternates: { canonical: presalePath(resolved.presaleId) } };
  const coin = coinShareIdentity(resolved);
  if (coin) return coinShareMetadata(coin);
  if (resolved.kind === "launch" && resolved.transfer.read.kind === "coin") {
    return { title: "Launch not confirmed", robots: { index: false, follow: false } };
  }
  return missingMetadata;
}

function chartWithAllInterval(chart: ReturnType<typeof coinChartOptions>, query: URLSearchParams, page: LaunchCoinPage) {
  if (typeof chart === "string" || chart.initialControls.range !== "all") return chart;
  // An interval in a link is intentional. A global All preference can belong to a different coin.
  if (linkedInterval(query.toString())) return chart;
  const trades = page.source.kind === "curve" && page.curve.state === "available" && !chart.source.migration && !chart.source.venuePoolKey
    ? page.curve.data.stats.all.trades : undefined;
  const now = Date.now();
  const interval = allChartInterval(chart.source.launchAt, now, trades);
  const coarse = allChartInterval(chart.source.launchAt, now);
  const fallback = interval === coarse ? null : { ...chart.initialControls, interval: coarse };
  return { ...chart, initialControls: { ...chart.initialControls, interval }, fallback };
}

// Keep the first plot usable if the optional, finer history is slow.
const DETAIL_BUDGET_MS = 150;

function entryAlternative(
  controls: ChartControls,
  snapshot: ChartSnapshot,
  query: URLSearchParams,
  chartFor: (query: URLSearchParams) => ReturnType<typeof chartWithAllInterval>,
): ChartControls | null {
  const search = query.toString();
  if (controls.range === "all") {
    if (linkedInterval(search) || !currentChartSnapshot(snapshot, Date.now())) return null;
    const interval = burstInterval(snapshotTrades(snapshot), controls.interval);
    return interval ? { ...controls, interval } : null;
  }
  const sections = snapshot.pools.map(([, read]) => read.section);
  if (linkedRange(search) || !quietRange(controls, sections, snapshot.readAt)) return null;
  const all = new URLSearchParams(query);
  all.set("range", "all");
  const wide = chartFor(all);
  return typeof wide === "string" ? null : wide.initialControls;
}

// The trade count only sizes the read. A missing or full page may need the age-based overview.
function overviewFallback(chart: Exclude<ReturnType<typeof chartWithAllInterval>, string>, snapshot: ChartSnapshot) {
  if (!("fallback" in chart) || !chart.fallback || snapshot.pools.length !== 1) return null;
  const count = snapshot.pools[0]?.[1].page?.candles.length ?? 0;
  return count === 0 || count >= CANDLE_PAGE.max ? chart.fallback : null;
}

function freshComparison(snapshot: ChartSnapshot, candidate: ChartSnapshot, fallback: boolean) {
  const now = Date.now();
  return currentChartSnapshot(candidate, now) && (fallback || currentChartSnapshot(snapshot, now));
}

function coversEntryPools(snapshot: ChartSnapshot, candidate: ChartSnapshot) {
  const previous = new Map(snapshot.pools);
  const returned = new Map(candidate.pools);
  return snapshot.pools.every(([pool]) => returned.has(pool))
    && candidate.pools.every(([pool, result]) => canWidenPool(result.section, previous.get(pool)?.section));
}

/** Decide the opening interval before streaming the plot. A saved quiet range
 * may widen, or a sparse launch overview may gain detail, never both here. */
async function readEntryChart(
  chart: Exclude<ReturnType<typeof chartWithAllInterval>, string>,
  chartFor: (query: URLSearchParams) => ReturnType<typeof chartWithAllInterval>,
  query: URLSearchParams,
  market: Parameters<typeof readChartSnapshot>[2],
) {
  const now = Date.now();
  const { initialControls: controls, source } = chart;
  const snapshot = await readChartSnapshot(source, controls, market, now);
  const first = { controls, snapshot };
  const fallback = overviewFallback(chart, snapshot);
  const next = fallback ?? entryAlternative(controls, snapshot, query, chartFor);
  if (!next) return first;
  const overview = controls.range === "all";
  // Include a venue discovered by the first curve read even if the page predates migration.
  const migration = source.migration ?? snapshot.pools.find(([pool]) => pool === source.curvePoolKey)?.[1].page?.migration ?? null;
  const read = readChartSnapshot({ ...source, migration }, next, market, Date.now());
  const candidate = await (overview && !fallback ? withinMarketTimeout(read, DETAIL_BUDGET_MS) : read).catch(() => null);
  if (!candidate) return first;
  if (overview && !freshComparison(snapshot, candidate, fallback !== null)) return first;
  if (!coversEntryPools(snapshot, candidate)) return first;
  if (fallback) {
    // Venue trades cannot fill a gap in the curve history.
    const curve = candidate.pools.find(([pool]) => pool === source.curvePoolKey)?.[1];
    return curve && contextImproves(sectionTrades([curve.section]), fallback, snapshotTrades(snapshot), controls, now)
      ? { controls: fallback, snapshot: candidate } : first;
  }
  const improved = contextImproves(snapshotTrades(candidate), next, snapshotTrades(snapshot), controls, now);
  const entry = improved ? { controls: next, snapshot: candidate } : first;
  return overview ? { ...entry, snapshot: { ...entry.snapshot, densityChecked: true } } : entry;
}

function observeDevCoinEntry(
  headers: Headers,
  timing: Readonly<{ canonicalWaitMs: number; setupMs: number; quoteMs: number; shellReadWaitMs: number; quoteSeeded: boolean }>,
  chart: ReturnType<typeof chartWithAllInterval>,
  chartRead: Promise<{ entry: Awaited<ReturnType<typeof readEntryChart>> | undefined; chartMs: number }> | undefined,
) {
  if (headers.get("host") !== "dev.blast.fun" || !webConfig().canonicalDev) return;

  const request = pageRequestKind(headers);
  void (chartRead ?? Promise.resolve(null)).then((history) => {
    const entry = history?.entry;
    observeMetric("launchpad.coin_entry", {
      ...timing, request, chartMs: history?.chartMs ?? null,
      chartSeeded: entry?.snapshot.pools.some(([, { section }]) => section.state === "available" || section.state === "empty") ?? false,
      chartWidened: entry !== undefined && typeof chart !== "string" && entry.controls.range !== chart.initialControls.range,
    });
  });
}

async function presaleDestination(presaleId: string, searchParams?: SearchParams) {
  const query = new URLSearchParams();
  for (const [key, values] of Object.entries((await searchParams) ?? {})) {
    for (const value of typeof values === "string" ? [values] : values ?? []) query.append(key, value);
  }
  return presalePath(presaleId) + (query.size ? `?${query}` : "");
}

async function timedCoinRead(params: Params) {
  const started = performance.now();
  const resolved = await resolveCoinPage(params);
  return { resolved, started, canonicalWaitMs: Math.round(performance.now() - started) };
}

// Keep this component synchronous. Even awaiting the environment flags put
// the module reference beyond the first 8 KiB delivered on dev, delaying
// script downloads until the coin read finished. Only the child needs I/O.
export default function CoinPage({ params, searchParams }: { params: Params; searchParams?: SearchParams }) {
  const flags = launchFlagsFor();
  return <LiveScreen enabled={flags.liveScreen}>{resolveScreen(params, searchParams, flags)}</LiveScreen>;
}

async function resolveScreen(params: Params, searchParams: SearchParams | undefined, flags: LaunchFlags) {
  const { resolved, started, canonicalWaitMs } = await timedCoinRead(params);
  if (resolved.kind === "not-found") notFound();
  if (resolved.kind === "presale") redirect(await presaleDestination(resolved.presaleId, searchParams));
  if (resolved.kind === "generic") return renderGenericCoin(resolved, flags, searchParams);
  // Decide HTTP status and presale redirects before streaming a successful page.
  const { read, ...transfer } = resolved.transfer;
  if (read.kind === "not-found") notFound();
  const requestHeaders = await headers();
  const screen = renderLaunchCoin((await params).coinKey, resolved.launchId, read.page, transfer, searchParams, flags, requestHeaders, { started, canonicalWaitMs });
  const direct = pageRequestKind(requestHeaders) === "document";
  return <CoinScreenBoundary fallback={direct ? <CoinLoading /> : null}>{direct ? screen : await screen}</CoinScreenBoundary>;
}

async function renderGenericCoin(coin: Readonly<{ coinType: string; name: string; symbol: string }>, { trading }: LaunchFlags, searchParams?: SearchParams) {
  const poolCoin = indexedPoolCoin(coin.coinType);
  if (!poolCoin) {
    const known = coreCoin(coin.coinType);
    return (
      <>
        <PageHeader title={<span className="ticker">{coin.name}</span>} sub={<Ticker symbol={coin.symbol} />}
          actions={trading && known && <BuyKnownCoin coinType={known.coinType} decimals={known.decimals} iconUrl={known.logoUrl} name={known.name} symbol={known.symbol} />}
          timing={{ "data-timed-page": "coin", "data-timing-state": "settled" }} />
        <CoinTypeTag coinType={coin.coinType} />
      </>
    );
  }

  const { coinType, name, symbol, decimals, logoUrl, poolKey, poolKeys, quote, major } = poolCoin;
  const [search, requestHeaders] = await Promise.all([searchParams, headers()]);
  const controls = parseChartControls(search ?? {}, DEFAULT_CHART_CONTROLS);
  const config = webConfig();
  const signing = config.signingChain ? { network: config.signingChain.network, privyAppId: config.privyAppId, nonce: requestHeaders.get("x-nonce") ?? "" } : undefined;
  return (
    <LegacyCoinScreen
      coinType={coinType} name={name} symbol={symbol} logoUrl={logoUrl} decimals={decimals} poolKey={poolKey} poolKeys={poolKeys} quote={quote} major={major}
      chart={<Suspense fallback={<CompactChartLoading external controls={controls} />}><PoolChart poolKey={poolKey} symbol={symbol} decimals={decimals} quote={quote} initialControls={controls} /></Suspense>}
      trade={trading ? <TradeBoundary>
        <GraduatedCoinTrade coinType={coinType} name={name} symbol={symbol} decimals={decimals} iconUrl={logoUrl} signing={signing} />
      </TradeBoundary> : null}
      legacy={poolCoin.category === "Legacy"}
      verified={poolCoin.category === "Legacy" && poolCoin.verifiedTeam}
      verifiedCommunity={"verifiedCommunity" in poolCoin && poolCoin.verifiedCommunity}
    />
  );
}

function holderNode({ signingChain }: ReturnType<typeof webConfig>) {
  return signingChain && { network: signingChain.network, baseUrl: signingChain.baseUrl };
}

function creatorSetup(fresh: FreshLaunch, config: ReturnType<typeof webConfig>, nonce: string) {
  if (fresh.status !== "read") return null;
  if (!config.signingChain || !hasReleasedSigningDeployment(config.expectedDeployment)) return null;
  return { config: config.signingChain, privyAppId: config.privyAppId, nonce };
}

async function renderLaunchCoin(
  coinKey: string,
  launchId: string,
  page: LaunchCoinPage,
  { browserMarket, explorer, details, verifiedTeam }: Omit<CoinPageTransfer, "read">,
  searchParams: SearchParams | undefined,
  flags: LaunchFlags,
  requestHeaders: Awaited<ReturnType<typeof headers>>,
  timing: Readonly<{ started: number; canonicalWaitMs: number }>,
) {
  // The curve and venue rails mount in the execution slot's `trade` contract,
  // only where the fresh launch object allows curve trading or the launch
  // migrated to its recorded venue; the opening round's facts and Join mount
  // in its `bid` contract while the launch object is in its opening round.
  // Complete migration mounts in its `migration` contract while MigrationReady.
  // They need a released, connected deployment; until then each says why
  // nothing can be signed.
  const [requestCookies, query] = await Promise.all([cookies(), searchParams]);
  const config = webConfig();
  const tradeAvailability = serverTradeAvailability(config, flags.trading);
  const connection = {
    privyAppId: config.privyAppId,
    nonce: requestHeaders.get("x-nonce") ?? "",
    migrationPosition: venueRoute(page)?.migration?.cursor ?? null,
  };
  const creator = creatorSetup(page.fresh, config, connection.nonce);
  const actions = {
    ...coinTradeActions(tradeAvailability),
    ...openingBidActions(
      serverOpeningAvailability("Joining the opening round"),
      serverOpeningAvailability("Settling the opening round"),
    ),
    ...MIGRATION_ACTIONS,
  };
  const search = query ?? {};
  const identity = coinIdentity(page);
  const urlControls = parseLiveChartControls(search, DEFAULT_CHART_CONTROLS);
  const savedControls = requestCookies.get(CHART_CONTROLS_COOKIE)?.value ?? "";
  const chartQuery = new URLSearchParams();
  for (const name of ["interval", "range"]) {
    const value = search[name];
    for (const field of typeof value === "string" ? [value] : value ?? []) chartQuery.append(name, field);
  }
  const requestedControls = preferredChartControls(savedControls, chartQuery.toString(), urlControls);
  const anchor = activityLink(launchId, search.activity);
  const market = browserMarket && page.confirmed && wantsInitialMarket(new Headers(requestHeaders), `/coin/${coinKey}`)
    ? initialMarketDependencies(browserMarket.expected, new Headers(requestHeaders))
    : null;
  const chartFor = (query: URLSearchParams) =>
    chartWithAllInterval(coinChartOptions(page, browserMarket, preferredChartControls(savedControls, query.toString(), urlControls)), query, page);
  const chart = chartFor(chartQuery);
  // A quiet chart may check one wider range while the rest of the screen streams.
  const chartStarted = performance.now();
  const chartRead = market && typeof chart !== "string"
    ? readEntryChart(chart, chartFor, chartQuery, market).catch(() => undefined)
        .then((entry) => ({ entry, chartMs: Math.round(performance.now() - chartStarted) }))
    : undefined;
  const initialChart = chartRead?.then(({ entry }) => entry);
  const initialActivity = market
    ? readActivityPage(launchId, listStart(launchId, anchor), market, activityFees).catch(() => undefined)
    : undefined;
  // Keep the shared USD rate seeded for the price headline and chart; each market slot streams on its own.
  const quoteStarted = performance.now();
  const quoteRate = market ? await initialQuoteRate(identity.quoteType, new Headers(requestHeaders)) : null;
  if (market) {
    observeDevCoinEntry(requestHeaders, {
      canonicalWaitMs: timing.canonicalWaitMs,
      setupMs: Math.round(chartStarted - timing.started) - timing.canonicalWaitMs,
      quoteMs: Math.round(performance.now() - quoteStarted),
      shellReadWaitMs: Math.round(performance.now() - timing.started),
      quoteSeeded: quoteRate !== null,
    }, chart, chartRead);
  }
  const slots = coinScreenSlots(page, actions, browserMarket, {
    holderNode: holderNode(config),
    chartControls: typeof chart === "string" ? requestedControls : chart.initialControls, initialChart, initialActivity, activity: { explorer, anchor }, theses: THESES, quoteLabel: "", compact: true,
  });
  // Only an unverified launch is guaranteed to have a wholly inert execution slot.
  // Show its reason immediately. No action may render outside the signer boundary.
  const execution = <TradeBoundary key={launchId} fallback={page.availability.kind === "unverified" ? slots.execution : undefined}>
    <CoinTradeExecution page={page} availability={tradeAvailability} connection={connection}>{slots.execution}</CoinTradeExecution>
  </TradeBoundary>;
  const refreshMs = refreshIntervalMs(page);
  // The live screen loads once and listens; its timer rests while the stream listens on a healthy read.
  const healthy = refreshMs === HEALTHY_REFRESH_MS && page.confirmed && browserMarket !== null;
  return (
    <>
      <HydrationBoundary state={quoteRate ?? undefined}>
        <BondingCoinScreen creator={creator} page={page} details={details ?? null} verified={verifiedTeam === true} slots={{ ...slots, execution }} expected={browserMarket?.expected ?? null} activityAnchored={anchor !== null} />
      </HydrationBoundary>
      <CoinLive launchId={launchId} coinType={identity.coinType} tradable={page.tradable} refreshMs={refreshMs} restWhileListening={flags.liveScreen && healthy} />
    </>
  );
}
