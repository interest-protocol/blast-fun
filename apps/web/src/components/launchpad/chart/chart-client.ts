import { candleBucketStart, readMigratedChart, readPoolCandles, readPoolTrades, TRADE_PAGE, type ChartRoute, type MigratedChart, type MigrationMarker, type PoolCandlePage, type PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { sectionFromRead, type Section } from "@blast/core/modules/launchpad-contract/section.ts";

import { responseError } from "#web/lib/errors.ts";
import { afterChartSourceRead, chartKey, chartRequest, initialChart, type ChartCandlePage, type ChartControls } from "./chart-model";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { wholeSeconds, sameChartMigration } from "./chart-live-model";

/**
 * Which pools the browser charts (through this app's `/api/launchpad/market`
 * routes, never blast-infra itself): the launch's curve pool, and the venue
 * pool its committed migration recorded. Nothing here is secret; the server
 * hands it to the page.
 */
export type ChartSource = Readonly<{
  /** The deployment the page serves; answers about another are Unavailable. Null checks nothing. */
  expected: ExpectedDeployment | null;
  curvePoolKey: string;
  /** The venue pool the committed migration recorded; null before migration or when none is tracked. */
  venuePoolKey: string | null;
  /** The committed migration from the coin summary; null before one. */
  migration: MigrationMarker | null;
  symbol: string;
  quoteSymbol: string;
  quoteType?: string | null;
  launchAt?: number;
  /** Immutable curve price at launch, in quote atoms per meme atom. */
  opening?: Readonly<{ timestampMs: number; price: string }>;
  /** An unknown scale prevents plotting prices in whole tokens. */
  memeDecimals: number | null;
  quoteDecimals: number | null;
}>;

/** The pools the chart reads: the curve, and the recorded venue pool when blast-infra charts it. */
type ChartPools = Pick<ChartSource, "curvePoolKey" | "venuePoolKey" | "migration">;

function chartRoute(source: ChartPools, migration: MigrationMarker | null): ChartRoute {
  const venue = source.venuePoolKey ?? migration?.venuePoolKey ?? null;
  return { curvePoolKey: source.curvePoolKey, venuePoolKey: chartsVenue(venue) ? venue : null };
}

/** Whether blast-infra charts this venue pool. One it does not is never read, so nothing may wait for it. */
export const chartsVenue = (venuePoolKey: string | null): boolean => venuePoolKey !== null && MIGRATOR_POOL_KEY.test(venuePoolKey);

/** One independently fenced pool read for a streaming chart's recovery. */
/** `unsettled`: the page may lack later trades of its own checkpoint, so it is drawn but a read must confirm it. */
export type ChartPoolRead = Readonly<{ section: Section<StreamChartPage>; page: StreamChartPage | null; unsettled?: boolean }>;
export type StreamChartPage = PoolCandlePage & Pick<ChartCandlePage, "liveTrades" | "truncated">;

/** An older REST page cannot take over a chart that advanced before a stream restart. */
export function chartReadAtLeast<T extends ChartPoolRead>(read: T, checkpoint: number | undefined): T {
  if (read.page && checkpoint !== undefined && (read.section.provenance?.checkpoint ?? -1) < checkpoint) {
    throw new Error("Chart history is behind the plotted checkpoint");
  }
  return read;
}

export type ChartSnapshot = Readonly<{
  /** The server already compared this overview to a fresh finer page. */
  densityChecked?: boolean;
  key: string;
  readAt: number;
  pools: readonly (readonly [pool: string, read: ChartPoolRead])[];
}>;

export function chartPoolKeys(source: ChartPools, controls: ChartControls, now: number): string[] {
  const { curvePoolKey, venuePoolKey } = chartRoute(source, source.migration);
  const { from, interval } = chartRequest(controls, now);
  // Live has no lower bound because it needs the previous close. History may
  // omit the curve only when even the bucket containing migration is outside it.
  if (venuePoolKey && source.migration?.curvePoolKey === curvePoolKey && source.migration.venuePoolKey === venuePoolKey &&
      from !== undefined && from > candleBucketStart(interval, source.migration.timestampMs)) return [venuePoolKey];
  return venuePoolKey ? [curvePoolKey, venuePoolKey] : [curvePoolKey];
}

export async function readChartSnapshot(source: ChartSource, controls: ChartControls, dependencies: MarketDataDependencies, now: number): Promise<ChartSnapshot> {
  const pools = chartPoolKeys(source, controls, now);
  const reads = await Promise.all(pools.map(async (pool) =>
    [pool, await readChartPool(pool, controls, dependencies, now, source.migration)] as const));
  // The curve can be first to report a migration. Read the newly required venue
  // in the same snapshot before an automatic range can commit.
  const curve = reads.find(([pool]) => pool === source.curvePoolKey)?.[1];
  const migration = source.migration ?? curve?.page?.migration ?? null;
  const venue = chartRoute(source, migration).venuePoolKey;
  if (venue && !pools.includes(venue)) {
    reads.push([venue, await readChartPool(venue, controls, dependencies, now, migration)]);
  }
  return {
    key: chartKey(controls),
    readAt: now,
    pools: reads.map(([pool, read]) => migration && read.page && !sameChartMigration(migration, read.page.migration)
      ? [pool, { section: { state: "unavailable", reason: "migration-history-mismatch" }, page: null }]
      : [pool, read]),
  };
}

/** A wider history may replace a pool only when it is fresh and keeps the trades already on screen. */
export function canWidenPool(next: Section<unknown>, shown?: Section<unknown>): boolean {
  if (next.state !== "available" && next.state !== "empty") return false;
  // A new venue can be empty. A pool already showing history cannot lose its trades when we zoom out.
  if (next.state === "empty" && shown && shown.state !== "empty") return false;
  const checkpoint = next.provenance.checkpoint;
  return checkpoint !== null && checkpoint >= (shown?.provenance?.checkpoint ?? 0);
}

export function chartFromSnapshot(source: ChartSource, controls: ChartControls, snapshot?: ChartSnapshot) {
  const key = chartKey(controls);
  const empty = initialChart(key, chartRoute(source, source.migration).venuePoolKey !== null, source.migration);
  if (snapshot?.key !== key) return empty;
  return snapshot.pools.reduce((state, [pool, read]) => afterChartSourceRead(
    state, key, pool === source.curvePoolKey ? "curve" : "venue", read.section, source.migration ?? read.page?.migration ?? state.migration,
  ), empty);
}

// The history tail keeps the prior close even when the selected range has no trades.
export function chartTailRequest(controls: ChartControls, now: number) {
  const { interval, limit, capped } = chartRequest(controls, now);
  return { interval, limit, capped };
}

export async function readChartPool(poolKey: string, controls: ChartControls, dependencies: MarketDataDependencies, now: number, migration: MigrationMarker | null = null): Promise<ChartPoolRead> {
  if (controls.range === "live") return readLiveTrades(poolKey, dependencies, migration);
  const read = await readPoolCandles(poolKey, chartTailRequest(controls, now), dependencies);
  if (read.status === "unavailable") return { section: sectionFromRead(read, () => false), page: null };
  if (read.data.kind === "refused") return { section: { state: "unavailable", reason: `refused:${read.data.error.code}`, provenance: read.provenance }, page: null };
  return { section: sectionFromRead({ ...read, data: read.data.value }, (page) => page.candles.length === 0), page: read.data.value };
}

/** The bounded tape gives Live real timestamps and the last observed trade even after a quiet spell. */
async function readLiveTrades(poolKey: string, dependencies: MarketDataDependencies, migration: MigrationMarker | null): Promise<ChartPoolRead> {
  const read = await readPoolTrades(poolKey, { limit: TRADE_PAGE.max }, dependencies);
  if (read.status === "unavailable") return { section: sectionFromRead(read, () => false), page: null };
  if (read.data.kind === "refused") return { section: { state: "unavailable", reason: `refused:${read.data.error.code}`, provenance: read.provenance }, page: null };
  const tape = read.data.value.trades;
  const liveTrades = tape.slice().reverse();
  const truncated = tape.length === TRADE_PAGE.max;
  const venue = poolKey.split(":")[0] as PoolCandlePage["venue"];
  const page: StreamChartPage = {
    poolKey, venue, source: venue === "blast_curve" ? "curve" : "venue",
    interval: "1s", migration, liveTrades, truncated,
    candles: wholeSeconds(liveTrades, truncated),
  };
  return { section: sectionFromRead({ ...read, data: page }, (page) => page.liveTrades?.length === 0), page };
}

/** A pool's newest trade among all up to `checkpoint`; null when it has none. */
export type NewestTrade = Readonly<{ trade: Pick<PoolTrade, "cursor" | "price"> | null; checkpoint: number }>;

/** Opening rounds' fills are no word on the price, so a few of them can come first. */
const NEWEST_TRADES = 20;

export async function readNewestTrade(poolKey: string, dependencies: MarketDataDependencies): Promise<NewestTrade> {
  // The read keeps none of a refusal's headers, and a busy server's wait is one of them.
  let refusal: Response | undefined;
  const fetch: typeof dependencies.fetch = async (input, init) => {
    const response = await dependencies.fetch(input, init);
    if (!response.ok) refusal ??= response;
    return response;
  };
  const read = await readPoolTrades(poolKey, { limit: NEWEST_TRADES }, { ...dependencies, fetch });
  if (read.status === "unavailable" || read.data.kind === "refused" || read.provenance.checkpoint === null) throw refusal ? responseError(null, refusal) : new Error("The pool's newest trade is unavailable");
  return { trade: read.data.value.trades.find(({ kind }) => kind !== "opening_round_fill") ?? null, checkpoint: read.provenance.checkpoint };
}

/**
 * One bounded page of each source's own candles for `controls`, read
 * independently. When the curve's page names a migration the page did not
 * know of, the venue pool it recorded is read too.
 */
export async function readChart(
  source: ChartSource,
  controls: ChartControls,
  dependencies: MarketDataDependencies,
  now: number,
  known: MigrationMarker | null = source.migration,
): Promise<MigratedChart> {
  const request = chartRequest(controls, now);
  const route = chartRoute(source, known);
  const chart = await readMigratedChart(route, request, dependencies);
  const learned = chartRoute(source, chart.migration);
  if (route.venuePoolKey !== null || learned.venuePoolKey === null) return chart;
  return readMigratedChart(learned, request, dependencies);
}
