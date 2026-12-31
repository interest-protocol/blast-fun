import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { matchesAppHomeLaneFilter, type AppHomeFilters, type AppHomeLaneFilter } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import {
  APP_HOME_BONDING_MIN_BPS,
  APP_HOME_COLUMN_ROWS,
  APP_HOME_COLUMNS,
  appHomeLaneRows,
  appHomeNewRows,
  compareBondingProgress,
  compareNewProgress,
  type AppHomeColumn,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_QUERY, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { PROMOTION_SPOTS } from "@blast/core/modules/social/contracts/promotions.ts";
import { tinyTradeSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { readStep } from "@blast/server/modules/social/read-steps.ts";

import {
  isBlastDust,
  isGraduated,
  isKnownDeployer,
  isPresaleNotTrading,
  selectHomeDiscoverPage,
  settledPriceOf,
  type Candidate,
  type HomeDiscoverBase,
  type HomeReadContext,
} from "./coins.ts";
import { fdvOf, readSupplies, supplyOf } from "./fdv.ts";
import { curveLiquidityUsd, readPoolLiquidityUsd } from "./pool-liquidity.ts";
import type { HomeBounds } from "./sql.ts";

/** A coin with a paid place in its column, until then. */
export type PaidLaneCoin = Readonly<{ column: AppHomeColumn; candidate: Candidate; endsAtMs: number }>;
/** One board of a build: its lanes, each Graduated coin's newest trade when the board is filtered by it, and an unfiltered board's paid coins. */
export type HomeBoardColumns = Readonly<{
  columns: Readonly<Record<AppHomeColumn, readonly Candidate[]>>;
  lastTrades?: ReadonlyMap<string, number>;
  paid?: readonly PaidLaneCoin[];
}>;

/**
 * What a board picks from: the filling curves (the fullest of each lane, `LANE_CURVES_BASE`; for a filtered board all of
 * them, `FILLING_CURVES_BASE`), and Discover's whole list with the presales raising now and the coins with a paid place.
 * `all` is that same list, or the plain one when it could not be read.
 */
export type AppHomeBases<Base = HomeDiscoverBase> = Readonly<{ curves: Base; all: Base; sales?: Base }>;
type ColumnBase = Pick<HomeDiscoverBase, "candidates" | "bounds"> & Partial<Pick<HomeDiscoverBase, "promotions">>;
type LaneTest = (column: AppHomeColumn, base: ColumnBase) => (candidate: Candidate) => boolean;

/** Facts the bases do not carry as the rows show them, read only for the filters that ask. */
type Observations = Readonly<{
  holders?: ReadonlyMap<string, number>;
  lastTrades?: ReadonlyMap<string, number>;
  presaleCaps?: ReadonlyMap<string, number>;
  liquidity?: ReadonlyMap<string, number>;
}>;

const keyOf = ({ facts }: Candidate) => facts.presale_id ?? facts.coin_type;

/**
 * The presales raising now as rows of a board: open and started, or past the end only when
 * funded or at the target. Progress is the fill and age the opening. Commits are not trades, so the
 * volume is zero; with no price or holders yet, a sale never passes a market cap or holders filter.
 */
function raisingSales(base: ColumnBase | undefined): readonly Candidate[] {
  if (!base) return [];
  const { clockMs } = base.bounds;
  return base.candidates.flatMap((candidate) => {
    const { facts } = candidate;
    if (facts.presale_id === null || (facts.lifecycle !== "open" && facts.lifecycle !== "funded")) return [];
    const target = BigInt(facts.raise_target);
    const raised = BigInt(facts.raised);
    const startMs = Number(facts.start_ms);
    const raising = startMs <= clockMs && (clockMs < Number(facts.end_ms) || raised >= target);
    if (target === 0n || (facts.lifecycle === "open" && !raising)) return [];
    return [{
      ...candidate, inputs: { ...candidate.inputs, volume: 0 }, launchedMs: startMs,
      progressBps: raised >= target ? 10_000 : Number(raised * 10_000n / target),
    }];
  });
}

const isSale = ({ facts }: Candidate) => isPresaleNotTrading(facts);

/** Every coin of each lane that `matches`, before any order or cut. */
function settledLanes(bases: AppHomeBases<ColumnBase>, matches: LaneTest): Readonly<Record<AppHomeColumn, readonly Candidate[]>> {
  // The bases are cached apart, so a coin that just graduated can still read as a filling curve or a raising sale.
  const graduated = bases.all.candidates.filter(({ facts }) => isGraduated(facts));
  const moved = new Set(graduated.map(({ coinType }) => coinType));
  const unmoved = ({ coinType }: Candidate) => !moved.has(coinType);
  const curves = bases.curves.candidates.filter((candidate) => candidate.progressBps != null && unmoved(candidate));
  const inBonding = (candidate: Candidate) => (candidate.progressBps ?? 0) >= APP_HOME_BONDING_MIN_BPS || candidate.facts.curve_lifecycle === "migration_ready";
  const sales = raisingSales(bases.sales).filter(unmoved);
  const lane = (column: "new" | "graduating", of: (candidate: Candidate) => boolean) => [
    ...curves.filter(of).filter(matches(column, bases.curves)),
    ...(bases.sales ? sales.filter(of).filter(matches(column, bases.sales)) : []),
  ];
  return {
    new: lane("new", (candidate) => !inBonding(candidate)),
    graduating: lane("graduating", (candidate) => inBonding(candidate) && (isSale(candidate) || !isBlastDust(candidate))),
    graduated: graduated.filter(matches("graduated", bases.all)),
  };
}

/**
 * A board's three columns (rules in `contracts/app-home.ts`). Each lane is settled first, then
 * filtered, then cut to its rows, so a coin that matches is never lost behind twenty that do not.
 */
export function appHomeColumns(
  bases: AppHomeBases<ColumnBase>,
  window: HomeWindow,
  filters: AppHomeFilters = {},
  { holders, lastTrades, presaleCaps, liquidity }: Observations = {},
): Readonly<Record<AppHomeColumn, readonly Candidate[]>> {
  const lanes = settledLanes(bases, (column, { bounds }) => (candidate) => matchesAppHomeLaneFilter(filters[column], {
    marketCapUsd: presaleCaps?.get(keyOf(candidate)) ?? candidate.marketCapUsd,
    holders: holders?.get(candidate.coinType) ?? null,
    volumeUsd: candidate.inputs.volume,
    liquidityUsd: liquidity?.get(candidate.coinType) ?? null,
    verified: isKnownDeployer(candidate.facts),
    launchedMs: candidate.launchedMs,
    progressBps: candidate.progressBps ?? null,
    lastTradeMs: lastTrades?.get(candidate.coinType) ?? null,
  }, bounds.clockMs));
  return {
    new: appHomeNewRows(lanes.new.toSorted(compareNewProgress), isSale, ({ launchedMs }) => launchedMs),
    graduating: appHomeLaneRows(lanes.graduating.toSorted(compareBondingProgress), isSale),
    graduated: selectHomeDiscoverPage({ ...bases.all, candidates: lanes.graduated }, {
      ...HOME_DEFAULT_QUERY, window, stage: "graduated", sort: "relevant", limit: APP_HOME_COLUMN_ROWS, page: 1,
    }, null).page,
  };
}

/**
 * The coins with a paid place, earliest payer first, each in the column these rules put it in now. The fullest curves
 * leave a quiet one out, and a quiet coin is the kind that buys a place: it comes from the list that adds the paid coins.
 * Under the dust line a coin keeps only the place it earns, as on Trending.
 */
export function paidLaneCoins(bases: AppHomeBases<ColumnBase>): readonly PaidLaneCoin[] {
  const { candidates = [], promotions = [] } = bases.sales ?? {};
  if (promotions.length === 0) return [];
  const curves = new Set(typesOf(bases.curves.candidates));
  const graduated = new Set(typesOf(bases.all.candidates.filter(({ facts }) => isGraduated(facts))));
  // The list is cached apart too, so it can be the first to know that a coin graduated.
  const more = candidates.filter(({ coinType, facts }) => !(isGraduated(facts) ? graduated : curves).has(coinType));
  const withMore = (base: ColumnBase) => ({ ...base, candidates: [...base.candidates, ...more] });
  const lanes = settledLanes({ ...bases, curves: withMore(bases.curves), all: withMore(bases.all) }, () => () => true);
  const byKey = new Map(APP_HOME_COLUMNS.flatMap((column) => lanes[column].map((candidate) => [keyOf(candidate), { column, candidate }] as const)));
  return promotions.flatMap(({ coinKey, endsAtMs }) => {
    const coin = byKey.get(coinKey);
    return coin && !isBlastDust(coin.candidate) ? [{ ...coin, endsAtMs }] : [];
  }).slice(0, PROMOTION_SPOTS.length);
}

/** The count a row shows (`readAppHomeMetrics`): the last one committed by the read's market checkpoint. */
const HOLDERS_SQL = `
  SELECT requested.coin_type, latest.holders::text AS value
  FROM unnest($1::text[]) AS requested(coin_type)
  CROSS JOIN LATERAL (
    SELECT h.holders FROM chain_read_v1.coin_holder_history h
    WHERE h.coin_type = requested.coin_type AND h.checkpoint <= $2::bigint AND h.timestamp_ms <= $3::bigint
    ORDER BY h.checkpoint DESC LIMIT 1
  ) latest`;
assertChainReadThroughViews(HOLDERS_SQL);

/** Each coin's newest trade since `$2`. A graduated coin trades on its DEX pool, and those swaps are not all on the activity tape. */
const lastTradesSql = (withSwaps: boolean) => `
  SELECT requested.coin_type, latest.timestamp_ms::text AS value
  FROM unnest($1::text[]) AS requested(coin_type)
  CROSS JOIN LATERAL (
    SELECT max(trade.timestamp_ms) AS timestamp_ms FROM (
      (SELECT a.timestamp_ms FROM chain_read_v1.activity a
      WHERE a.coin_type = requested.coin_type AND a.timestamp_ms >= $2::bigint AND a.timestamp_ms <= $3::bigint
        AND a.checkpoint <= $4::bigint AND a.kind = ANY($5::text[]) AND NOT ${tinyTradeSql("a")}
      ORDER BY a.timestamp_ms DESC LIMIT 1)${withSwaps ? `
      UNION ALL
      (SELECT s.timestamp_ms FROM chain_read_v1.dex_swap_volume s
      WHERE s.coin_type = requested.coin_type AND s.timestamp_ms >= $2::bigint AND s.timestamp_ms <= $3::bigint
        AND s.checkpoint <= $4::bigint AND s.venue IN ('cetus', 'bluefin') AND NOT coalesce(s.usd_value < ${TINY_TRADE_USD}, false)
      ORDER BY s.timestamp_ms DESC LIMIT 1)` : ""}
    ) trade
  ) latest
  WHERE latest.timestamp_ms IS NOT NULL`;
const LAST_TRADES_SQL = lastTradesSql(true);
const LAST_TAPE_TRADES_SQL = lastTradesSql(false);
assertChainReadThroughViews(LAST_TRADES_SQL);
assertChainReadThroughViews(LAST_TAPE_TRADES_SQL);

const TRADE_KINDS = ["trade_buy", "trade_sell"];
const typesOf = (candidates: readonly Candidate[]) => [...new Set(candidates.map(({ coinType }) => coinType))];

async function readValues(db: ReadableDatabase, sql: string, coins: readonly string[], rest: readonly unknown[]): Promise<ReadonlyMap<string, number>> {
  if (coins.length === 0) return new Map();
  const { rows } = await db.read<{ coin_type: string; value: string }>(sql, [coins, ...rest]);
  return new Map(rows.map(({ coin_type, value }) => [coin_type, Number(value)]));
}

const readHolders = (db: ReadableDatabase, coins: readonly string[], { marketCheckpoint, marketClockMs, clockMs }: HomeBounds) =>
  readValues(db, HOLDERS_SQL, coins, [marketCheckpoint, marketClockMs ?? clockMs]);

function readLastTrades(db: ReadableDatabase, coins: readonly string[], { bounds, kinds }: HomeDiscoverBase, seconds: number) {
  const tradeKinds = TRADE_KINDS.filter((kind) => kinds.includes(kind));
  if (tradeKinds.length === 0) return new Map<string, number>();
  const { clockMs, dexClockMs, marketCheckpoint } = bounds;
  const withSwaps = dexClockMs !== undefined && tradeKinds.length === TRADE_KINDS.length;
  return readValues(db, withSwaps ? LAST_TRADES_SQL : LAST_TAPE_TRADES_SQL, coins, [clockMs - seconds * 1_000, clockMs, marketCheckpoint, tradeKinds]);
}

/** No more terms reads at once than the rows of one lane ask for. */
const TERMS_AT_ONCE = APP_HOME_COLUMN_ROWS;

/** A coin that graduated from a presale can have its supply only in the sale's terms, as its row does. */
async function readPresaleCaps(graduated: readonly Candidate[], { terms, nowMs, signal }: HomeReadContext): Promise<ReadonlyMap<string, number>> {
  const missing = graduated.filter(({ facts }) => facts.presale_id !== null && facts.total_supply === null && facts.supply === null && settledPriceOf(facts, nowMs) !== null);
  if (!terms || missing.length === 0) return new Map();
  const caps = new Map<string, number>();
  for (let from = 0; from < missing.length; from += TERMS_AT_ONCE) {
    const coins = missing.slice(from, from + TERMS_AT_ONCE);
    const supplies = await readSupplies(terms, coins.map(({ facts }) => facts.presale_id!), signal);
    for (const { facts } of coins) {
      const id = facts.presale_id!;
      const supply = supplyOf(supplies.get(id)?.supply.total ?? null, facts.escrowed)?.circulating ?? null;
      const cap = fdvOf(settledPriceOf(facts, nowMs)?.price ?? null, supply, facts.sale_decimals);
      if (cap !== null) caps.set(id, Number(cap));
    }
  }
  return caps;
}

/**
 * Each filtered board's columns, one promise per set of `filters`, and each Graduated coin's newest trade when that
 * board is filtered by it. A fact several boards ask for is one read: it does not depend on the bound a board sets.
 */
export function readFilteredHomeBoards(
  db: ReadableDatabase, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases, boards: readonly AppHomeFilters[],
): readonly Promise<HomeBoardColumns>[] {
  const graduated = bases.all.candidates.filter(({ facts }) => isGraduated(facts));
  const countsCurves = (filters: AppHomeFilters) => filters.new?.min_holders !== undefined || filters.graduating?.min_holders !== undefined;
  const countsGraduated = (filters: AppHomeFilters) => filters.graduated?.min_holders !== undefined;
  const byCap = (filters: AppHomeFilters) => filters.graduated?.min_cap !== undefined || filters.graduated?.max_cap !== undefined;
  const secondsOf = (filters: AppHomeFilters) => filters.graduated?.trade_seconds;
  const byLiquidity = (filter: AppHomeLaneFilter | undefined) => filter?.min_liquidity !== undefined || filter?.max_liquidity !== undefined;
  const byCurveLiquidity = (filters: AppHomeFilters) => byLiquidity(filters.new) || byLiquidity(filters.graduating);
  const counted = [...(boards.some(countsCurves) ? bases.curves.candidates : []), ...(boards.some(countsGraduated) ? graduated : [])];
  // The newer base's bounds, as the rows' own counts are read (`readAppHome`), so a row never shows fewer than the filter asks.
  const newest = bases.curves.bounds.marketCheckpoint >= bases.all.bounds.marketCheckpoint ? bases.curves.bounds : bases.all.bounds;
  const holdersRead = counted.length === 0 ? undefined
    : readStep("app_home", "filter_holders", () => readHolders(db, typesOf(counted), newest), { window });
  // The longest look back finds every shorter one's newest trade too; each board then keeps to its own.
  const seconds = Math.max(...boards.map((filters) => secondsOf(filters) ?? -1));
  const lastTradesRead = seconds < 0 ? undefined
    : readStep("app_home", "filter_last_trades", async () => readLastTrades(db, typesOf(graduated), bases.all, seconds), { window });
  const presaleCapsRead = !boards.some(byCap) ? undefined
    : readStep("app_home", "filter_presale_caps", () => readPresaleCaps(graduated, context), { window });
  // A curve's is in its facts. Only a filter on Graduated reads the pools, and only that board waits for them, or fails with them.
  // A coin that graduated since the curves were read is a pool's, never its old curve's.
  const pooled = new Set(typesOf(graduated));
  const curveLiquidity = !boards.some(byCurveLiquidity) ? undefined
    : curveLiquidityUsd(bases.curves.candidates.flatMap(({ facts }) => pooled.has(facts.coin_type) ? [] : [facts]), newest);
  const poolLiquidityRead = !boards.some((filters) => byLiquidity(filters.graduated)) || graduated.length === 0 ? undefined
    : readStep("app_home", "filter_liquidity", () => readPoolLiquidityUsd(db, graduated.map(({ facts }) => facts), newest, context), { window });
  return boards.map(async (filters) => {
    const [holders, lastTrades, presaleCaps, poolLiquidity] = await Promise.all([
      countsCurves(filters) || countsGraduated(filters) ? holdersRead : undefined,
      secondsOf(filters) === undefined ? undefined : lastTradesRead,
      byCap(filters) ? presaleCapsRead : undefined,
      byLiquidity(filters.graduated) ? poolLiquidityRead : undefined,
    ]);
    const liquidity = new Map([...(byCurveLiquidity(filters) ? curveLiquidity ?? [] : []), ...(poolLiquidity ?? [])]);
    return { columns: appHomeColumns(bases, window, filters, { holders, lastTrades, presaleCaps, liquidity }), lastTrades };
  });
}
