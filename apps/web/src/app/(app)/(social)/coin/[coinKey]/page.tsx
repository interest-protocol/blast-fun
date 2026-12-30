import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { readSuiCirculation } from "./sui-circulation.ts";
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

import { BondingCoinScreen, LegacyCoinScreen } from "#web/components/social/bonding/BondingCoinScreen.tsx";
import { CompactChartLoading } from "#web/components/launchpad/chart/CoinChart.tsx";
import { FirstVisit } from "#web/components/social/coins/FirstVisit.tsx";
import { PoolChart } from "#web/components/social/coins/PoolChartEntry.tsx";
import { UntrackedCoinScreen } from "#web/components/social/coins/UntrackedCoinScreen.tsx";
import { type ChartControls, allChartInterval, CHART_CONTROLS_COOKIE, choseAllInterval, choseNothing, DEFAULT_CHART_CONTROLS, LIVE_CHART_CONTROLS, opensOnSeconds, parseLiveChartControls, linkedRange, preferredChartControls, quietRange } from "#web/components/launchpad/chart/chart-model.ts";
import { CoinLive } from "#web/components/launchpad/coin/CoinLive.tsx";
import { LiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { coinIdentity, sectionData, venueRoute } from "#web/components/launchpad/coin/coin-view.ts";
import { coinChartOptions } from "#web/components/launchpad/coin/coin-chart-options.ts";
import { coinScreenSlots, type CoinActionSlots, type ThesesSlot } from "#web/components/launchpad/coin/CoinSlots.tsx";
import { readActivityPage } from "#web/components/launchpad/activity/activity-client.ts";
import { listStart } from "#web/components/launchpad/activity/activity-feed.ts";
import { canWidenPool, readChartSnapshot, type ChartSnapshot } from "#web/components/launchpad/chart/chart-client.ts";
import { initialMarketDependencies, initialQuoteRate, wantsInitialMarket, withinMarketTimeout } from "#web/modules/launchpad-coin/initial-market.ts";
import { CoinMigrationSlot } from "#web/components/launchpad/migration/CoinMigrationSlot.tsx";
import { openingBidActions } from "#web/components/launchpad/opening/opening-slot.tsx";
import { CoinTradeExecution, GraduatedCoinTrade } from "#web/components/launchpad/trade/CoinTradeEntry.tsx";
import { coinTradeActions } from "#web/components/launchpad/trade/coin-trade-slot.tsx";
import { LaunchTheses } from "#web/components/launchpad/theses/LaunchThesesEntry.tsx";
import { hasReleasedSigningDeployment, serverTradeAvailability, serverOpeningAvailability } from "#web/components/launchpad/trade/server-availability.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { refreshIntervalMs } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { parseCoinRouteKey, readCoinRoute, readPostQuantumMark } from "#web/modules/launchpad-coin/read.ts";
import { coinKeyForName } from "#web/lib/backend-api/coin-name.ts";
import { coinShareIdentity, coinShareMetadata } from "#web/modules/launchpad-coin/share.ts";
import { activityAnchor } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { FreshLaunch } from "@blast/core/modules/launchpad-coin/fresh-types.ts";
import type { CoinPageTransfer } from "@blast/core/modules/launchpad-coin/transfer.ts";
import { coinMarks, indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";

// This server instance always targets the same configured market relay.
const activityRelay = { retryAt: 0, facts: 0 };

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

const THESES: ThesesSlot = (launch) => <LaunchTheses {...launch} />;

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

/** The chart's own fields of the page's query. */
function chartSearchOf(search: Awaited<SearchParams> = {}): URLSearchParams {
  const query = new URLSearchParams();
  for (const name of ["interval", "range"]) {
    const value = search[name];
    for (const field of typeof value === "string" ? [value] : value ?? []) query.append(name, field);
  }
  return query;
}

/** When the coin launched, and its trades of the last day: the coin's own count, or its curve's and pool's where that is more or missing. */
function launchPace({ curve, venue, coin }: LaunchCoinPage): [launchedAt: number | undefined, dayTrades: number] {
  const [bonding, pool, whole] = [sectionData(curve), venue && sectionData(venue), sectionData(coin)];
  const pools = (bonding?.stats.day.trades ?? 0) + (pool?.stats.day.trades ?? 0);
  return [bonding?.launch.createdAtMs, Math.max(pools, whole?.stats.day.trades ?? 0)];
}

function chartWithAllInterval(chart: ReturnType<typeof coinChartOptions>, chosen: boolean, page: LaunchCoinPage) {
  if (typeof chart === "string" || chart.initialControls.range !== "all") return chart;
  if (chosen) return chart;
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
  chosen: boolean,
  controls: ChartControls,
  snapshot: ChartSnapshot,
  query: URLSearchParams,
  chartFor: (query: URLSearchParams) => ReturnType<typeof chartWithAllInterval>,
): ChartControls | null {
  const search = query.toString();
  if (controls.range === "all") {
    if (chosen || !currentChartSnapshot(snapshot, Date.now())) return null;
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
  chosen: boolean,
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
  const next = fallback ?? entryAlternative(chosen, controls, snapshot, query, chartFor);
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

async function renderGenericCoin(coin: Readonly<{ coinType: string; name: string; symbol: string; iconUrl?: string | null; postQuantum?: string }>, { trading }: LaunchFlags, searchParams?: SearchParams) {
  const poolCoin = indexedPoolCoin(coin.coinType);
  if (!poolCoin) return <UntrackedCoinScreen coinType={coin.coinType} name={coin.name} symbol={coin.symbol} iconUrl={coin.iconUrl} postQuantum={coin.postQuantum} trading={trading} />;

  const { coinType, name, symbol, decimals, logoUrl, poolKey, poolKeys, quote, major } = poolCoin;
  const [search, requestHeaders, requestCookies, postQuantum, suiCirculation] = await Promise.all([
    searchParams, headers(), cookies(), major ? undefined : readPostQuantumMark(coinType),
    coinType === SUI_COIN_TYPE ? readSuiCirculation() : undefined,
  ]);
  const saved = requestCookies.get(CHART_CONTROLS_COOKIE)?.value ?? "", query = chartSearchOf(search).toString();
  const controls = preferredChartControls(saved, query, DEFAULT_CHART_CONTROLS, poolKey, false, true);
  const firstVisit = choseNothing(saved, query, poolKey);
  const config = webConfig();
  const signing = config.signingChain ? { network: config.signingChain.network, privyAppId: config.privyAppId, nonce: requestHeaders.get("x-nonce") ?? "" } : undefined;
  const chartLoading = <CompactChartLoading external controls={firstVisit ? LIVE_CHART_CONTROLS : controls} />;
  return (
    <LegacyCoinScreen
      coinType={coinType} name={name} symbol={symbol} logoUrl={logoUrl} decimals={decimals} poolKey={poolKey} poolKeys={poolKeys} quote={quote} major={major} suiCirculation={suiCirculation}
      chartLoading={chartLoading}
      chart={<Suspense fallback={chartLoading}><FirstVisit firstVisit={firstVisit}><PoolChart poolKey={poolKey} symbol={symbol} decimals={decimals} quote={quote} initialControls={controls} /></FirstVisit></Suspense>}
      trade={trading ? <TradeBoundary>
        <GraduatedCoinTrade coinType={coinType} name={name} symbol={symbol} decimals={decimals} iconUrl={logoUrl} signing={signing} />
      </TradeBoundary> : null}
      legacy={poolCoin.category === "Legacy"}
      postQuantum={postQuantum}
      dev={"dev" in poolCoin ? poolCoin.dev : null}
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
  const savedControls = requestCookies.get(CHART_CONTROLS_COOKIE)?.value ?? "";
  const chartQuery = chartSearchOf(search);
  const urlControls = choseNothing(savedControls, chartQuery.toString(), launchId) && opensOnSeconds(...launchPace(page), Date.now())
    ? LIVE_CHART_CONTROLS : parseLiveChartControls(search, DEFAULT_CHART_CONTROLS);
  const requestedControls = preferredChartControls(savedControls, chartQuery.toString(), urlControls, launchId);
  const anchor = activityLink(launchId, search.activity);
  const market = browserMarket && page.confirmed && wantsInitialMarket(new Headers(requestHeaders), `/coin/${coinKey}`)
    ? initialMarketDependencies(browserMarket.expected, new Headers(requestHeaders))
    : null;
  const choseAll = (query: URLSearchParams) => choseAllInterval(savedControls, query.toString(), launchId);
  const chartFor = (query: URLSearchParams) =>
    chartWithAllInterval(coinChartOptions(page, browserMarket, preferredChartControls(savedControls, query.toString(), urlControls, launchId)), choseAll(query), page);
  const chart = chartFor(chartQuery);
  // A quiet chart may check one wider range while the rest of the screen streams.
  const chartStarted = performance.now();
  const chartRead = market && typeof chart !== "string"
    ? readEntryChart(choseAll(chartQuery), chart, chartFor, chartQuery, market).catch(() => undefined)
        .then((entry) => ({ entry, chartMs: Math.round(performance.now() - chartStarted) }))
    : undefined;
  const initialChart = chartRead?.then(({ entry }) => entry);
  const initialActivity = market
    ? readActivityPage(launchId, listStart(launchId, anchor), market, activityRelay).catch(() => undefined)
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
        <BondingCoinScreen creator={creator} page={page} details={details ?? null} marks={coinMarks(identity.coinType ?? "", verifiedTeam)} slots={{ ...slots, execution }} expected={browserMarket?.expected ?? null} activityAnchored={anchor !== null} />
      </HydrationBoundary>
      <CoinLive launchId={launchId} coinType={identity.coinType} tradable={page.tradable} refreshMs={refreshMs} restWhileListening={flags.liveScreen && healthy} />
    </>
  );
}
