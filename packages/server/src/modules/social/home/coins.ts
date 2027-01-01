import { isCommunityMarket } from "../community-trending.ts";
import { readRecordedHigh } from "./recorded-high.ts";
import { observedHomePrice, readCoinLiquidity } from "./pool-liquidity.ts";
import { createQuoteOf, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { postQuantumCoinSql, verifiedTeamSql } from "@blast/server/modules/social/read-model/verified-team.ts";
import { socialParameter } from "@blast/server/modules/social/route-kit/validation.ts";
import { z } from "zod";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinLabel } from "@blast/core/modules/social/contracts/financial-wire.ts";
import type { PresaleTermsReader } from "@blast/core/modules/presale/terms/index.ts";
import { isExactPoolCoin, poolDetails } from "@blast/server/config/exact-pool.ts";
import { coinMarks, fromCatalog, indexedPoolCoin, listedMeme } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { identitySql, namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { addressesOfAccountsSql } from "@blast/core/modules/social/presales/sql.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import {
  HOME_COINS_MAX_IDS,
  HOME_DEFAULT_WINDOW,
  HOME_PREVIEW_ROWS,
  HOME_RECENT_BUY_MIN_USD,
  HOME_RECENT_BUY_MS,
  HOME_SPARK_POINTS,
  HOME_TOP_HOLDERS,
  HOME_WINDOW_MS,
  HOME_MAX_HOLDERS,
  HOME_NEW_SPAN_MS,
  type HomeActivity,
  type HomeTopHolders,
  type HomeCoin,
  type HomeCoinsByIds,
  type HomeCoinsPage,
  type HomeCurve,
  type HomeParticipant,
  type HomeStage,
  type HomeRecentBuy,
  type HomeV1Window,
  type HomeTrendingWindow,
  isHomeV1Window,
} from "@blast/core/modules/social/contracts/home.ts";
import { tradesInApp } from "@blast/core/modules/social/contracts/trades.ts";
import { readAsOf } from "@blast/server/modules/social/items/as-of.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { readPriceHistories } from "@blast/server/modules/social/prices/history.ts";
import { latestWindowPriceSql, rollingPriceAtSql } from "@blast/server/modules/social/prices/price-at.ts";
import { PRICE_TIER_SPAN_MS, type PricePoint } from "@blast/core/modules/social/contracts/prices.ts";
import type { readTrackedPoolLaunches, readTrackedPoolMarket, TrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import { createSemaphore, SemaphoreTimeoutError, type Semaphore } from "@blast/server/lib/concurrency.ts";
import { BudgetLapsed, optionalSource, withinBudget } from "@blast/server/modules/social/optional-source.ts";
import { readDiscoverFacts, readPaidFacts, sharedAnswer, type DiscoverSharing, type DiscoverSnapshot } from "./discover-facts.ts";
import { discoverPastLineOf, readPastLines } from "./past-lines.ts";
import { createTrendingPages, trendingPosition } from "./trending-pages.ts";
import { sharedLoad } from "../read-cache.ts";
import { PROMOTED_TOP, type LivePromotion } from "@blast/core/modules/social/contracts/promotions.ts";
import { readLivePromotions } from "../promotions/orders.ts";
import { readStep, readSteps, type ReadSteps } from "@blast/server/modules/social/read-steps.ts";
import { curveProgressBps } from "@blast/core/modules/launchpad-contract/discovery.ts";
import { LAUNCH_LIFECYCLES, quoteRemaining, type LaunchLifecycle } from "@blast/core/modules/launchpad-contract/discovery-views.ts";
import {
  activityOf,
  actorOf,
  countsOf,
  participantOf,
  previewOf,
  quoteAssetOf,
  shareBps,
  totalsOf,
  type IdentityRow,
  type WindowCountsRow,
} from "@blast/server/modules/social/home/aggregate.ts";
import { hasDexVolumeRead, readDexVolumes, recentVolumeOf, type HomeDexRead } from "@blast/server/modules/social/home/dex-volume.ts";
import type { HomeTraderStats } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { POOL_SIDES_BUDGET_MS, POOL_SIDES_COLD_BUDGET_MS, POOL_SIDES_STATEMENT_TIMEOUT_MS, poolNetsWithin, readPoolNets, type CoinNet, type PoolNetHold } from "@blast/server/modules/social/home/pool-sides.ts";
import { holderBalanceSql, HOLDER_HEALTH_BUDGET_MS, HOLDER_HEALTH_COLD_BUDGET_MS, HOLDER_HEALTH_STATEMENT_TIMEOUT_MS, holderHealthWithin, knownTraderStatsOf, readHolderHealth, sidesNetUsd, type TraderStatsFields, type HolderHealthHold, type HolderHealthRow } from "@blast/server/modules/social/home/trader-stats.ts";
import { fdvOf, outstandingSaleTokensSql, presaleTotalSupply, readSupplies, supplyOf } from "@blast/server/modules/social/home/fdv.ts";
import {
  decodeHomeCursor,
  HOME_DUST_USD,
  HOME_GRADUATED_DUST_USD,
  pageOf,
  passesFilters,
  rankInputs,
  relevanceScore,
  saleIsIdle,
  saleSlots,
  scoreOfSlots,
  upcomingSaleWhy,
  whyShown,
  type HomeCursor,
  type DiscoverQuery,
  type Rankable,
  type SaleTraction,
  type TradeCoverage,
} from "@blast/server/modules/social/home/rank.ts";
import {
  GROUPED_GROUP,
  GROUPED_SELECT,
  PRESALE_SAVERS,
  Params,
  SIDES_GROUP,
  sidesSelect,
  homeSpan,
  idsScope,
  readHomeBounds,
  rowsWithSql,
  scopedHomeCoinsSql,
  selectHome,
  visibleKinds,
  whySalesSql,
  type ActorScope,
  type GroupedRow,
  type HomeBounds,
  type HomeSpan,
  type RowsRequest,
  type SaleScope,
  type SideRow,
} from "@blast/server/modules/social/home/sql.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";

type TrackedMarkets = Awaited<ReturnType<typeof readTrackedPoolMarket>>;

/**
 * The coin items of Home (contract in `contracts/home.ts`): Discover's page
 * over every trading coin, and the same items by id for the Watchlist.
 *
 * Statements, none growing with the number of accounts or with history:
 *
 * 1. the watermark's bounds and `as_of`;
 * 2. the candidates' facts: every shown trading coin, the price
 *    now and at the 24 h cutoff (indexed reads with a fallback for sparse history), the
 *    latest holder count and the count at the window's start
 *    (`coin_holder_history` by key, the second scanning back through the
 *    window's changes) and its lifecycle times;
 * 3. the window's sums per (sale, identity, kind, quote asset) over the
 *    window's activity rows (`sql.ts`), from which the counts and the totals
 *    of every coin follow without a second scan;
 * 4. for the page's coins only: the newest participants per coin (the
 *    preview), the biggest holders now (`coin_balances`, an account's
 *    wallets as one, the sale's and pools' addresses left out), their
 *    identities and their follower counts, the active whys on each sale
 *    (`whySalesSql`), and the sales' terms for FDV and the holders' shares
 *    (the terms reader, cached).
 *
 * Ranking and paging happen in memory over the bounded candidate set
 * (`rank.ts`): candidate selection, filters, order and the keyset cursor all
 * see the whole universe, never one fetched page.
 */

export type FactsRow = Readonly<{
  presale_id: string | null;
  coin_type: string;
  symbol: string;
  name: string;
  icon_url: string | null;
  verified_team: boolean;
  post_quantum?: string | null;
  tracked_pool_only: boolean;
  sale_decimals: number;
  lifecycle: string;
  venue: string;
  pool_id: string | null;
  quote_type: string;
  quote_symbol: string;
  quote_decimals: number;
  start_ms: string;
  end_ms: string;
  raise_target: string;
  raised: string;
  participants: string;
  /** Whether a presale has an allowlist (then it has no wallet cap); null for any other coin, absent on rows cached before it. */
  allowlisted?: boolean | null;
  opened_ms: string | null;
  /** When it started trading: a sale's migration, a curve coin's launch. */
  launched_ms: string | null;
  /** A curve coin's launch (its curve pool); null for a sale. */
  launch_id: string | null;
  /** A curve coin's live supply in atoms; a sale's comes from its terms. */
  supply: string | null;
  /** The indexed currency's total supply in atoms. */
  total_supply: string | null;
  price_usd: string | null;
  price_as_of_ms: string | null;
  price_checkpoint: string | null;
  price_24h_usd: string | null;
  open_24h_as_of_ms: string | null;
  change_24h_from_ms: string | null;
  holders: string | null;
  holders_as_of_ms: string | null;
  /** The holder count at the window's start: the last change at or before it; null when none is indexed by then. */
  holders_at_start: string | null;
  /** USD per whole quote coin now, to value a sale's raise or a curve's target. */
  quote_price_usd: string | null;
  /** When that price was observed; absent from rows cached before it was read. */
  quote_price_as_of_ms?: string | null;
  /** A sale's tokens still held in vesting, in atoms; outside its market cap. */
  escrowed: string | null;
  /** A Blast curve coin's curve lifecycle (`LAUNCH_LIFECYCLES`); null for any other coin. */
  curve_lifecycle: string | null;
  /** A curve's quote reserve and graduation target in quote atoms; null for any other coin, or while unindexed. */
  quote_reserve: string | null;
  graduation_target: string | null;
  /**
   * When the coin graduated on Blast and started trading on a DEX: its first
   * DEX pool's creation, for a migrated curve and for a migrated sale alike (a
   * sale falls back to its migration event when no pool row is indexed yet).
   * Null for anything that has not graduated here.
   */
  graduated_ms: string | null;
  /** A presale not trading yet, on a Trending read with presales (`social_presale_savers`): savers now and gained in the last hour and day; absent otherwise. */
  savers?: number | null;
  savers_1h?: number | null;
  savers_24h?: number | null;
  /** A Graduating curve with a buy or sell in the last 24 hours (`homeClosestCurveSources`); absent on every other read. */
  recently_traded?: boolean;
}>;

type HomePriceOptions = Pick<HomeReadContext, "includeLiveInputs" | "includeRollingChange" | "trackedPoolLaunches">;

/** $1 clock (the 24 h move's end), $2 the window's start (new holders' baseline), then the scope's own parameters. */
const trackingStarts = fromCatalog(() => new Map<string, number>(poolDetails().flatMap((coin) =>
  coin.trackingStartedAtMs === undefined ? [] : [[coin.coinType, coin.trackingStartedAtMs] as const])));

function factsSql(scope: SaleScope, params: Params, options: HomePriceOptions = {}): string {
  const clock = `${params.add(0)}::bigint`;
  const windowFrom = `${params.add(0)}::bigint`;
  const cutoff = `${clock} - ${HOME_WINDOW_MS["24h"]}`;
  const source = scopedHomeCoinsSql(scope, params);
  const shorter = options.includeRollingChange ? clock : undefined;
  const trackingStart = "coalesce(tracking.started_at_ms, 0)";
  const trackedCoinTypes = params.add([...trackingStarts().keys()]);
  const trackedCoinStarts = params.add([...trackingStarts().values()]);
  // Only Trending's presales carry savers. `OFFSET 0` keeps the lateral a subquery, so the view's
  // grouping runs per sale on its index instead of over every watchlist row.
  const savers = scope.kind === "discover" && scope.presales ? {
    columns: ", sv.savers, sv.gained_1h AS savers_1h, sv.gained_24h AS savers_24h",
    join: `LEFT JOIN LATERAL (
    SELECT s.savers, s.gained_1h, s.gained_24h FROM ${PRESALE_SAVERS} s WHERE p.presale_id IS NOT NULL AND p.lifecycle <> 'migrated' AND s.presale_id = p.presale_id OFFSET 0
  ) sv ON TRUE`,
  } : { columns: "", join: "" };
  const fillingCurves = scope.kind === "discover" && Boolean(scope.filling);
  // A curve has no presale, and joining the sales' supplies cost a filtered board's thousand curves half their read (2026-12-23).
  const saleSupply = fillingCurves ? { total: "NULL", join: "" } : {
    total: "ps.total_supply",
    join: "LEFT JOIN chain_read_v1.presale_coin_supply ps ON p.presale_id IS NOT NULL AND ps.coin_type = p.sale_token",
  };
  // A price-only row (`isPriceOnly`) leaves out supply, so market cap and FDV, and holders, even when the chain holds them.
  const hasMarket = scope.kind === "ids" && scope.priceOnly ? " AND NOT (p.tracked_pool_only AND p.pool_id IS NULL)" : "";
  const recentlyTraded = scope.kind === "discover" && scope.almost ? ", p.recently_traded" : "";
  const earliest = `greatest(${cutoff}, ${trackingStart} - 1)`;
  const projectedAt = `CASE WHEN pr.usd_price IS NOT NULL AND pr.as_of_ms <= ${clock}
    THEN greatest(${earliest}, pr.as_of_ms) ELSE ${earliest} END`;
  // Mostly quiet curves: their last price is rarely in the final minutes.
  const curveList = scope.kind === "discover" && Boolean(scope.filling || scope.almost || scope.launched);
  const lastPrice = options.includeRollingChange ? `LEFT JOIN LATERAL (
    SELECT last.usd_price, last.as_of_ms
    FROM LATERAL (
      SELECT 1 WHERE p.lifecycle = 'migrated' AND (${projectedAt}) < ${clock}
      OFFSET 0
    ) needs_fallback
    CROSS JOIN LATERAL (${latestWindowPriceSql("p.sale_token", projectedAt, clock, !curveList)}) last
  ) last_24h ON TRUE` : "";
  const price = options.includeRollingChange ? "coalesce(last_24h.usd_price, pr.usd_price)" : "pr.usd_price";
  const priceTime = options.includeRollingChange ? "coalesce(last_24h.as_of_ms, pr.as_of_ms)" : "pr.as_of_ms";
  return `SELECT p.presale_id, p.sale_token AS coin_type, p.sale_symbol AS symbol, p.sale_name AS name, p.sale_icon_url AS icon_url,
    ${verifiedTeamSql("p.presale_id", "p.sale_token")} AS verified_team, ${postQuantumCoinSql("p.sale_token")} AS post_quantum, p.tracked_pool_only,
    p.sale_decimals::int AS sale_decimals, p.lifecycle, p.venue, p.pool_id, p.quote_type, p.quote_symbol, p.quote_decimals::int AS quote_decimals,
    p.start_ms::text AS start_ms, p.end_ms::text AS end_ms, p.raise_target::text AS raise_target, p.total_commitments::text AS raised,
    p.participants::text AS participants,
    CASE WHEN p.presale_id IS NOT NULL THEN (SELECT listed.wallet_cap IS NULL FROM chain_read_v1.presales listed WHERE listed.presale_id = p.presale_id) END AS allowlisted,
    lc.opened_ms::text AS opened_ms, coalesce(lc.migrated_ms, lp.created_at_ms)::text AS launched_ms,
    lp.pool_id AS launch_id, cs.supply::text AS supply, coalesce(cs.total_supply, ${saleSupply.total})::text AS total_supply,
    trim_scale(${price})::text AS price_usd, (${priceTime})::text AS price_as_of_ms,
    ${options.includeLiveInputs ? "(SELECT market_checkpoint::text FROM chain_read_v1.watermark)" : "NULL::text"} AS price_checkpoint,
    trim_scale(open_24h.usd_price)::text AS price_24h_usd, open_24h.as_of_ms::text AS open_24h_as_of_ms,
    CASE WHEN open_24h.as_of_ms > ${cutoff} THEN open_24h.as_of_ms::text END AS change_24h_from_ms,
    h.holders::text AS holders, h.timestamp_ms::text AS holders_as_of_ms, h0.holders::text AS holders_at_start,
    trim_scale(qp.usd_price)::text AS quote_price_usd, qp.as_of_ms::text AS quote_price_as_of_ms,
    CASE WHEN p.presale_id IS NOT NULL THEN (${outstandingSaleTokensSql("p.presale_id")}) END AS escrowed,
    lp.lifecycle AS curve_lifecycle, trunc(lp.quote_reserve)::text AS quote_reserve, trunc(lp.graduation_target)::text AS graduation_target,
    CASE WHEN lp.lifecycle = 'migrated' OR (p.presale_id IS NOT NULL AND p.lifecycle = 'migrated') THEN coalesce((
      SELECT min(gp.created_at_ms) FROM chain_read_v1.pools gp WHERE gp.coin_type = p.sale_token AND gp.venue <> 'blast_curve'
    ), lc.migrated_ms)::text END AS graduated_ms${savers.columns}${recentlyTraded}
  FROM ${source} p
  LEFT JOIN unnest(${trackedCoinTypes}::text[], ${trackedCoinStarts}::bigint[]) AS tracking(coin_type, started_at_ms)
    ON tracking.coin_type = p.sale_token
  LEFT JOIN LATERAL (
    SELECT max(l.timestamp_ms) FILTER (WHERE l.state = 'opened') AS opened_ms,
      max(l.timestamp_ms) FILTER (WHERE l.state = 'migrated') AS migrated_ms
    FROM chain_read_v1.presale_lifecycle l WHERE l.presale_id = p.presale_id
  ) lc ON TRUE
  LEFT JOIN chain_read_v1.pools lp ON p.presale_id IS NULL AND lp.coin_type = p.sale_token AND lp.venue = 'blast_curve'
  LEFT JOIN chain_read_v1.coins cs ON p.presale_id IS NULL AND cs.coin_type = p.sale_token${hasMarket}
  ${saleSupply.join}
  LEFT JOIN ${displayPriceOf("p.sale_token")} pr ON pr.as_of_ms >= ${trackingStart}
  LEFT JOIN ${displayPriceOf("p.quote_type")} qp ON TRUE
  LEFT JOIN LATERAL (${rollingPriceAtSql("p.sale_token", cutoff, shorter, trackingStart)}) open_24h ON TRUE
  ${lastPrice}
  LEFT JOIN LATERAL (
    SELECT ch.holders, ch.timestamp_ms FROM chain_read_v1.coin_holder_history ch
    WHERE ch.coin_type = p.sale_token${hasMarket} ORDER BY ch.checkpoint DESC LIMIT 1
  ) h ON TRUE
  LEFT JOIN LATERAL (
    SELECT ch.holders FROM chain_read_v1.coin_holder_history ch
    WHERE ch.coin_type = p.sale_token AND ch.timestamp_ms <= ${windowFrom}${hasMarket} ORDER BY ch.checkpoint DESC LIMIT 1
  ) h0 ON TRUE
  ${savers.join}`;
}

const checkFactsSql = fromCatalog(() => assertChainReadThroughViews(factsSql({ kind: "discover", presales: { clockMs: 0, fromMs: 0 }, curves: { fromMs: 0, toMs: 0, marketCheckpoint: 0, kinds: [] } }, new Params(), {
  includeLiveInputs: true,
  includeRollingChange: true,
})));

/** The facts of every sale in `scope`, keyed by presale id; `span` dates the price clock and the new holders' baseline. */
export async function readCoinFacts(db: ReadableDatabase, scope: SaleScope, span: Pick<HomeSpan, "fromMs" | "toMs">, options: HomePriceOptions = {}): Promise<ReadonlyMap<string, FactsRow>> {
  if (scope.kind === "ids" && scope.presaleIds.length === 0) return new Map();
  checkFactsSql();
  const params = new Params();
  const text = factsSql(scope, params, options);
  params.values[0] = span.toMs;
  params.values[1] = span.fromMs;
  const { rows } = await db.read<FactsRow>(text, params.values);
  const launches = await trackedLaunchesOf(rows, options.trackedPoolLaunches);
  return new Map(rows.map((row) => {
    const launchedMs = launches.get(row.coin_type);
    return [row.presale_id ?? row.coin_type, launchedMs === undefined ? row : { ...row, launched_ms: String(launchedMs) }];
  }));
}

/**
 * A tracked pool coin has no Blast launch, so its Age is when its package was
 * published (never when tracking began); every other coin keeps its launch.
 * A price-only coin has none either: its package's last upgrade is no launch.
 */
async function trackedLaunchesOf(rows: readonly FactsRow[], read: HomeReadContext["trackedPoolLaunches"]): Promise<ReadonlyMap<string, number>> {
  const coinTypes = rows.flatMap((row) => (row.tracked_pool_only && !isPriceOnly(row) && row.launched_ms === null ? [row.coin_type] : []));
  if (coinTypes.length === 0 || !read) return new Map();
  return optionalSource("tracked_pool_launches", () => read(coinTypes), new Map());
}

/** A saved coin with a price and no market here (`priceOnlyCoinSource`): every tracked pool coin names its pool, this one has none. */
const isPriceOnly = (facts: Pick<FactsRow, "tracked_pool_only" | "pool_id">) => facts.tracked_pool_only && facts.pool_id === null;

/** Keep the original sources when a process assembles activity from shared facts. */
function selectedScope(facts: Iterable<FactsRow>, restrictActivity: boolean): SaleScope {
  return {
    kind: "selected",
    restrictActivity,
    coins: Array.from(facts, (row) => ({
      source_id: row.presale_id ?? row.coin_type,
      presale_id: row.presale_id,
      sale_token: row.coin_type,
      quote_type: row.quote_type,
      quote_symbol: row.quote_symbol,
      quote_decimals: row.quote_decimals,
      sale_decimals: row.sale_decimals,
      sale_symbol: row.symbol,
      sale_name: row.name,
      sale_icon_url: row.icon_url,
      lifecycle: row.lifecycle,
    })),
  };
}

/** The window's sums per (sale, identity, kind, quote asset). */
export async function readSides(db: ReadableDatabase, request: RowsRequest, recentBuyFromMs?: number): Promise<readonly SideRow[]> {
  if ((request.sales.kind === "ids" && request.sales.presaleIds.length === 0) || (request.sales.kind === "selected" && request.sales.coins.length === 0)) return [];
  const params = new Params();
  // Tiny trades stay for the volume sums; the counts skip them (`sidesSelect`).
  const rows = rowsWithSql({ ...request, keepTiny: true }, params);
  // Keep one event's fields together, ordered by timestamp and cursor, in the existing aggregate.
  // A priced buy under the floor is skipped here, so dust never hides the real buy before it.
  const recentBuy = recentBuyFromMs === undefined ? "" : `,
    (max(ARRAY[w.timestamp_ms, w.checkpoint, w.tx_slot, w.event_slot, w.part, w.quote_amount, trim_scale(w.usd_value)]::numeric[])
      FILTER (WHERE w.kind = 'trade_buy' AND NOT w.tiny AND w.timestamp_ms > ${params.add(recentBuyFromMs)}::bigint
        AND w.quote_amount > 0 AND (w.usd_value IS NULL OR w.usd_value >= ${params.add(HOME_RECENT_BUY_MIN_USD)}::numeric)))::text[] AS recent_buy`;
  const text = selectHome(rows, `${sidesSelect(recentBuy)} ${SIDES_GROUP}`);
  assertChainReadThroughViews(text);
  return (await db.read<SideRow>(text, params.values)).rows;
}

/** The newest `perSale` participants of each sale in the request's scope. */
export async function readTopParticipants(db: ReadableDatabase, request: RowsRequest, perSale: number): Promise<readonly GroupedRow[]> {
  if ((request.sales.kind === "ids" && request.sales.presaleIds.length === 0) || (request.sales.kind === "selected" && request.sales.coins.length === 0)) return [];
  const params = new Params();
  const limit = params.add(perSale);
  const text = selectHome(`${rowsWithSql(request, params)},
  home_grouped AS (${GROUPED_SELECT} ${GROUPED_GROUP})`, `SELECT ranked.sale, ranked.who, ranked.account_id, ranked.wallet, ranked.events_total, ranked.latest_ms, ranked.latest_kind
  FROM (SELECT g.*, row_number() OVER (PARTITION BY g.sale ORDER BY g.latest_ms::bigint DESC, g.who) AS rn FROM home_grouped g) ranked
  WHERE ranked.rn <= ${limit}::int`);
  assertChainReadThroughViews(text);
  return (await db.read<GroupedRow>(text, params.values)).rows;
}

const IDENTITIES_SQL = `SELECT account_id, callsign, display_name, avatar_url, x_handle, verified
  FROM social_account_identities WHERE account_id = ANY($1::uuid[])`;

/** Public followers only, the profile page's rule (`profiles/connections.ts`), so both show one number. */
const FOLLOWERS_SQL = `SELECT f.target_id AS account_id, count(*)::int AS followers
  FROM social_follows f JOIN social_accounts a ON a.account_id = f.follower_account_id AND a.privacy = 'public'
  WHERE f.target_kind = 'account' AND f.target_id = ANY($1::text[]) GROUP BY f.target_id`;

/** $1 sale ids: the active whys per sale (a why on an unstamped trade counts for the sale whose coin it names). */
const POSTS_SQL = `SELECT x.sale, count(*)::int AS posts
  FROM (${whySalesSql("(w.presale_id = ANY($1::text[]) OR w.presale_id IS NULL)")}) x
  WHERE x.sale = ANY($1::text[]) GROUP BY x.sale`;
assertChainReadThroughViews(POSTS_SQL);

/** The active whys of each sale, keyed by sale (absent means none). */
export async function readDiscussionCounts(db: ReadableDatabase, presaleIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
  if (presaleIds.length === 0) return new Map();
  const { rows } = await db.read<{ sale: string; posts: number }>(POSTS_SQL, [[...new Set(presaleIds)]]);
  return new Map(rows.map((row) => [row.sale, row.posts]));
}

export type HolderRow = Readonly<{ coin_type: string; who: string; account_id: string | null; wallet: string; single_wallet?: boolean; balance: string; service_kind?: string | null; service_name?: string | null }>;

/**
 * Balances read per coin beyond the holders asked for, so an account whose
 * wallets all sit just below the holders shown can still be found.
 */
const HOLDER_HEADROOM = 50;

/**
 * Balances read when one coin is asked for (its holders page, or one coin by
 * id): the 1,000 largest, the same cut `chain_read_v1.coin_balances` keeps
 * for a tracked coin.
 */
const ONE_COIN_HOLDER_ROWS = 1000;

/**
 * The biggest holders of each coin now, from `chain_read_v1.coin_balances`:
 * an account's wallets summed into one holder (the naming rule as of now),
 * an unnamed wallet its own; the sale's own object, its pool and any pool
 * address left out (they hold the supply, not a position), `0x0`, whose
 * burned balance the view lists but the live supply already subtracts. Listed
 * service wallets stay (they hold the coin; only the Top 10 figure leaves them
 * out): once the reader may read blast-infra's list, an unnamed one is tagged
 * with its kind and name. $1
 * coin types, $2 the addresses left out, $3 the clock, $4 holders per coin,
 * $5 balances read per coin, $6 the rank to start after, $7 whether only
 * accounts that share their portfolio are named (the coin's Holders, which
 * sets figures beside each name): every other account's wallets are then
 * unnamed holders of their own, never summed, so no row joins them.
 *
 * Each step after the first reads by index and is bounded by the rows
 * before it, so no row estimate for the view can make it slow (joining every
 * holder to every named wallet let one pick a nested loop over all of them,
 * past Home's 2 s statement timeout):
 *
 * 1. `home_top`: each coin's `$5` largest balances (a tracked coin's view
 *    rows are its 1,000 largest; a launch or sale coin sorts all its holders).
 * 2. `home_named`: the owners of those wallets, by address.
 * 3. `home_account_wallets`: every wallet of those owners, by account.
 * 4. `home_coin_accounts`: which of those accounts hold each coin, found once. Joined in
 *    the next step instead, it was found again for every wallet: 59 of 80 ms.
 * 5. `home_account_balances`: those wallets' balances of the coin (by
 *    `(coin_type, owner)`, or among a tracked coin's 1,000 view rows), so
 *    each account sums all its wallets.
 *
 * An account none of whose wallets is among a coin's `$5` largest balances
 * is not listed for it, and one account holding most of those balances can
 * leave fewer than `$4` holders listed.
 */
const topHoldersSql = (services: boolean) => `WITH home_top AS MATERIALIZED (
    SELECT home_coin.coin_type, top.owner, top.balance
    FROM (SELECT DISTINCT unnest($1::text[]) AS coin_type) home_coin
    CROSS JOIN LATERAL (
      SELECT cb.owner, cb.balance FROM chain_read_v1.coin_balances cb
      WHERE cb.coin_type = home_coin.coin_type AND ${holderBalanceSql(false)}
      ORDER BY cb.balance DESC, cb.owner
      LIMIT $5::int) top
  ),
  home_named AS MATERIALIZED (
    SELECT n.* FROM (${namedWalletsOfSql("ARRAY(SELECT DISTINCT t.owner FROM home_top t)")}) n WHERE n.named_from_ms <= $3::bigint
      AND (NOT $7::boolean OR EXISTS (SELECT 1 FROM social_accounts s WHERE s.account_id = n.account_id AND s.portfolio_public))
  ),
  home_account_wallets AS MATERIALIZED (
    SELECT n.* FROM (${namedWalletsOfSql(`ARRAY(SELECT mine.address FROM (${addressesOfAccountsSql("ARRAY(SELECT DISTINCT hn.account_id FROM home_named hn)")}) mine)`)}) n
    WHERE n.named_from_ms <= $3::bigint AND n.account_id IN (SELECT hn.account_id FROM home_named hn)
  ),
  home_coin_accounts AS MATERIALIZED (
    SELECT DISTINCT t.coin_type, hn.account_id FROM home_top t JOIN home_named hn ON hn.address = t.owner
  ),
  home_account_balances AS MATERIALIZED (
    SELECT home_coin.coin_type, held.owner, held.balance
    FROM (
      SELECT ca.coin_type, array_agg(DISTINCT w.address) AS addresses
      FROM home_coin_accounts ca
      JOIN home_account_wallets w ON w.account_id = ca.account_id
      GROUP BY ca.coin_type
    ) home_coin
    CROSS JOIN LATERAL (
      SELECT cb.owner, cb.balance FROM chain_read_v1.coin_balances cb
      WHERE cb.coin_type = home_coin.coin_type AND cb.owner = ANY(home_coin.addresses) AND ${holderBalanceSql(false)}
    ) held
  ),
  home_holders AS (
    SELECT b.coin_type,
      ${identitySql("w.account_id", "b.owner")} AS who,
      w.account_id::text AS account_id, min(b.owner) AS wallet, min(b.owner) = max(b.owner) AS single_wallet, sum(b.balance) AS balance
    FROM (SELECT t.coin_type, t.owner, t.balance FROM home_top t UNION SELECT h.coin_type, h.owner, h.balance FROM home_account_balances h) b
    LEFT JOIN (SELECT hn.address, hn.account_id FROM home_named hn UNION SELECT aw.address, aw.account_id FROM home_account_wallets aw) w ON w.address = b.owner
    GROUP BY b.coin_type, 2, w.account_id
  )
  SELECT ranked.coin_type, ranked.who, ranked.account_id, ranked.wallet, ranked.single_wallet, ranked.balance::text AS balance,
    ${services ? "ws.kind AS service_kind, ws.name AS service_name" : "NULL::text AS service_kind, NULL::text AS service_name"}
  FROM (SELECT h.*, row_number() OVER (PARTITION BY h.coin_type ORDER BY h.balance DESC, h.who) AS rn FROM home_holders h) ranked${services ? `
  LEFT JOIN chain_read_v1.wallet_services ws ON ranked.account_id IS NULL AND ws.owner = ranked.wallet` : ""}
  WHERE ranked.rn > $6::int AND ranked.rn <= $4::int + $6::int
  ORDER BY ranked.coin_type, ranked.rn`;
const TOP_HOLDERS_SQL = `SELECT home_result.* FROM (${topHoldersSql(false)}) AS home_result`;
const TOP_HOLDERS_SERVICES_SQL = `SELECT home_result.* FROM (${topHoldersSql(true)}) AS home_result`;
assertChainReadThroughViews(TOP_HOLDERS_SQL);
assertChainReadThroughViews(TOP_HOLDERS_SERVICES_SQL);

/** The top holders of the trading coins in `facts`, keyed by coin type. `portfolioNames`: name only accounts that share their portfolio. */
export async function readTopHolders(db: ReadableDatabase, facts: readonly Pick<FactsRow, "presale_id" | "pool_id" | "launch_id" | "coin_type">[], bounds: Pick<HomeBounds, "clockMs" | "hasWalletServices">, limit = HOME_TOP_HOLDERS, afterRank = 0, portfolioNames = false): Promise<ReadonlyMap<string, readonly HolderRow[]>> {
  if (facts.length === 0) return new Map();
  const excluded = [...new Set(facts.flatMap((row) => [row.presale_id, row.pool_id, row.launch_id].filter((id): id is string => typeof id === "string")))];
  const perCoin = facts.length === 1 ? ONE_COIN_HOLDER_ROWS : limit + HOLDER_HEADROOM;
  const sql = bounds.hasWalletServices ? TOP_HOLDERS_SERVICES_SQL : TOP_HOLDERS_SQL;
  const { rows } = await db.read<HolderRow>(sql, [facts.map((row) => row.coin_type), excluded, bounds.clockMs, limit, perCoin, afterRank, portfolioNames]);
  const byCoin = new Map<string, HolderRow[]>();
  for (const row of rows) byCoin.set(row.coin_type, [...(byCoin.get(row.coin_type) ?? []), row]);
  return byCoin;
}

/** A listed service wallet's tag (blast-infra's kind and name), only on a holder that is one. */
export function serviceOf(row: Pick<HolderRow, "service_kind" | "service_name">): { service?: { kind: string; name: string } } {
  // blast-infra's name has no length bound; the contract's does (64).
  const name = row.service_name?.trim().slice(0, 64);
  return row.service_kind && name ? { service: { kind: row.service_kind, name } } : {};
}

/** The holders as the item carries them: named where the naming rule names them now, each with its share of the supply. */
export function topHoldersOf(rows: readonly HolderRow[], supply: string | null, identities: ReadonlyMap<string, IdentityRow>): HomeTopHolders {
  const holders = rows.map((row) => ({ actor: actorOf({ account_id: row.account_id, wallet: row.wallet }, identities), balance: row.balance, share_bps: shareBps(row.balance, supply), ...serviceOf(row) }));
  const balance = rows.reduce((sum, row) => sum + BigInt(row.balance), 0n);
  return { holders, share_bps: holders.length === 0 ? null : shareBps(balance.toString(), supply) };
}

export type People = Readonly<{ identities: ReadonlyMap<string, IdentityRow>; followers: ReadonlyMap<string, number> }>;

/** The identities and Blast follower counts of these accounts (two key lookups). */
export async function readPeople(db: ReadableDatabase, accountIds: readonly string[]): Promise<People> {
  const ids = [...new Set(accountIds)];
  if (ids.length === 0) return { identities: new Map(), followers: new Map() };
  const [identities, followers] = await Promise.all([
    db.read<IdentityRow>(IDENTITIES_SQL, [ids]),
    db.read<{ account_id: string; followers: number }>(FOLLOWERS_SQL, [ids]),
  ]);
  return {
    identities: new Map(identities.rows.map((row) => [row.account_id, row])),
    followers: new Map(followers.rows.map((row) => [row.account_id, row.followers])),
  };
}

/** Grouped rows and their sides as participants, per sale. */
export function participantsBySale(grouped: readonly GroupedRow[], sides: readonly SideRow[], people: People): ReadonlyMap<string, HomeParticipant[]> {
  const sidesOf = new Map<string, SideRow[]>();
  for (const row of sides) {
    const key = `${row.sale}\u0000${row.who}`;
    sidesOf.set(key, [...(sidesOf.get(key) ?? []), row]);
  }
  const result = new Map<string, HomeParticipant[]>();
  for (const row of grouped) {
    const participant = participantOf({ grouped: row, sides: sidesOf.get(`${row.sale}\u0000${row.who}`) ?? [], ...people });
    result.set(row.sale, [...(result.get(row.sale) ?? []), participant]);
  }
  return result;
}

export { observedHomePrice };

type MobileMarketInputs = Readonly<{
  presale_id: string | null;
  coin_type: string;
  open_usd: string | null;
  window_open_usd?: string | null;
  escrowed: string | null;
}>;

/**
 * Read the opening price and outstanding vesting for the trading rows on this page. The hour opens at the last price
 * at or before its start, however long the coin was quiet before it, as the day does.
 */
function mobileMarketSql(windowOpen: boolean) {
  const sql = `SELECT coin.presale_id, coin.coin_type, trim_scale(opening.usd_price)::text AS open_usd, vesting.escrowed
    ${windowOpen ? ", trim_scale(window_open.usd_price)::text AS window_open_usd" : ""}
  FROM unnest($1::text[], $2::text[], $4::bigint[]) AS coin(coin_type, presale_id, tracking_start_ms)
  LEFT JOIN LATERAL (${rollingPriceAtSql("coin.coin_type", "$3::bigint", undefined, "coin.tracking_start_ms")}) opening ON TRUE
  ${windowOpen ? `LEFT JOIN LATERAL (${rollingPriceAtSql("coin.coin_type", "$5::bigint", undefined, "coin.tracking_start_ms")}) window_open ON TRUE` : ""}
  LEFT JOIN LATERAL (
    ${outstandingSaleTokensSql("coin.presale_id")}
  ) vesting ON coin.presale_id IS NOT NULL`;
  assertChainReadThroughViews(sql);
  return sql;
}

const MOBILE_MARKET_SQL = mobileMarketSql(false);
const WINDOW_MARKET_SQL = mobileMarketSql(true);

async function readMobileMarket(db: ReadableDatabase, trading: readonly FactsRow[], hourStart: number, windowStart?: number) {
  if (trading.length === 0) return new Map<string, MobileMarketInputs>();
  const { rows } = await db.read<MobileMarketInputs>(windowStart === undefined ? MOBILE_MARKET_SQL : WINDOW_MARKET_SQL, [
    trading.map((coin) => coin.coin_type),
    trading.map((coin) => coin.presale_id),
    hourStart,
    trading.map((coin) => trackingStarts().get(coin.coin_type) ?? 0),
    ...(windowStart === undefined ? [] : [windowStart]),
  ]);
  return new Map(rows.map((row) => [row.presale_id ?? row.coin_type, row]));
}

export type CoinInputs = Readonly<{
  facts: FactsRow;
  activity: HomeActivity;
  /** The Relevant score the read ranked it by (`rank.ts`). */
  score: number;
  nowMs: number;
  supply: string | null;
  totalSupply: string | null;
  posts: number;
  spark: readonly PricePoint[];
  top_holders: HomeTopHolders;
  mobileMarket?: MobileMarketInputs;
  includeLiveInputs?: boolean;
  includeCurve?: boolean;
  rollingChangeClockMs?: number;
  /** A presale not trading yet on Trending with presales: adds `sale.savers`, and an upcoming sale's why. */
  sale?: CandidateSale;
}>;

function isTradable(facts: FactsRow): boolean {
  return facts.lifecycle === "migrated" && tradesInApp(facts.venue) &&
    (facts.venue.toLowerCase() !== "aftermath" || facts.pool_id !== null);
}

function tradeCoverageOf(facts: FactsRow): TradeCoverage {
  if (facts.tracked_pool_only) return "indexed";
  return facts.presale_id === null ? "own_pool" : "every_venue";
}

function dayChangeOf(facts: FactsRow, price: ReturnType<typeof observedHomePrice>, clockMs: number | undefined) {
  // A dated current mark can be the only observable price, including a just-opened pool.
  const singlePrice = facts.price_24h_usd === null && clockMs !== undefined && facts.lifecycle === "migrated" &&
    price && price.asOfMs >= (trackingStarts().get(facts.coin_type) ?? 0) && price.asOfMs > clockMs - HOME_WINDOW_MS["24h"] && price.asOfMs <= clockMs
    ? price
    : null;
  const openUsd = facts.price_24h_usd ?? singlePrice?.price ?? null;
  const from = facts.change_24h_from_ms == null ? singlePrice?.asOfMs : Number(facts.change_24h_from_ms);
  const lastPrice = price && (clockMs === undefined || price.asOfMs >= Number(facts.open_24h_as_of_ms))
    ? price.price
    : null;
  const change = changeBps(lastPrice, openUsd);
  const minute = 60_000;
  const baselineUntil = clockMs === undefined ? undefined : Math.min(
    (Math.floor(clockMs / minute) + 1) * minute,
    from === undefined ? Infinity : from + HOME_WINDOW_MS["24h"],
  );
  return {
    baselineUntil,
    openUsd,
    change_24h_bps: change,
    ...(from !== undefined && change !== null && { change_24h_from_ms: from }),
  };
}

const ATOMS = /^(0|[1-9][0-9]*)$/;
const atomsOf = (value: string | null) => (value !== null && ATOMS.test(value) ? BigInt(value) : null);
const isLaunchLifecycle = (value: string | null): value is LaunchLifecycle => LAUNCH_LIFECYCLES.some((lifecycle) => lifecycle === value);

/**
 * A curve coin's curve (`HomeCoin.curve`): progress over the view's reserve
 * and target through the SDK, so a SUI curve and a USDC curve compare by
 * percent, never by atoms. Ready to migrate or migrated is 10,000 with
 * nothing left. Null for a coin without a curve.
 */
export function curveOf(facts: Pick<FactsRow, "curve_lifecycle" | "quote_reserve" | "graduation_target">): HomeCurve | null {
  const lifecycle = facts.curve_lifecycle;
  if (!isLaunchLifecycle(lifecycle)) return null;
  if (lifecycle === "migration_ready" || lifecycle === "migrated") return { lifecycle, progress_bps: 10_000, quote_remaining: "0" };
  const reserve = atomsOf(facts.quote_reserve);
  const target = atomsOf(facts.graduation_target);
  if (reserve === null || target === null || target === 0n) return { lifecycle, progress_bps: null, quote_remaining: null };
  return {
    lifecycle,
    progress_bps: Number(curveProgressBps(lifecycle, reserve, target)),
    quote_remaining: quoteRemaining(reserve, target).toString(),
  };
}

/** A curve still filling (`live`, `migration_ready`): not yet on a DEX. */
export const isFillingCurve = (facts: Pick<FactsRow, "curve_lifecycle">) =>
  facts.curve_lifecycle === "live" || facts.curve_lifecycle === "migration_ready";

// A curve still filling trades on its curve, not a DEX: its volume stays its curve trades, never a DEX figure.
const onDex = <T extends Pick<FactsRow, "curve_lifecycle">>(rows: readonly T[]) => rows.filter((row) => !isFillingCurve(row));
/**
 * A coin the Graduated lists show: a migrated sale or curve, or a listed meme coin, also one that launched on another
 * platform (Jose, 2026-12-26: "there's no problem to put them there"). Any other catalog coin (`tracked_pool_only`, such as
 * SUI or WAL) stays out (Jose, 2026-11-28).
 */
export const isGraduated = (facts: Pick<FactsRow, "lifecycle" | "curve_lifecycle" | "tracked_pool_only" | "coin_type">) =>
  facts.lifecycle === "migrated" && !isFillingCurve(facts) && (!facts.tracked_pool_only || listedMeme(facts.coin_type) !== undefined);

/** The opt-in curve fields (`curve=1`): the curve's progress and when the coin graduated. */
const curveFieldsOf = (facts: FactsRow) => ({
  curve: curveOf(facts),
  graduated_ms: facts.graduated_ms === null ? null : Number(facts.graduated_ms),
});

/** A presale's terms; `savers` only on Trending's presales. */
const saleFieldsOf = (facts: FactsRow, savers: number | undefined) => facts.presale_id === null ? null : {
  start_ms: Number(facts.start_ms), end_ms: Number(facts.end_ms), raise_target: facts.raise_target, raised: facts.raised, participants: Number(facts.participants),
  ...(savers !== undefined && { savers }),
};

/** Whether the coin wears the check on every page (`coinMarks`). Discover's `known_deployer` filter reads the same value. */
export const isKnownDeployer = (facts: Pick<FactsRow, "verified_team" | "coin_type">) => coinMarks(facts.coin_type, facts.verified_team).verified;

function identityMarks(facts: Pick<FactsRow, "verified_team" | "post_quantum" | "coin_type">): Pick<HomeCoin, "verified_team" | "post_quantum"> {
  return {
    ...(isKnownDeployer(facts) ? { verified_team: true } : {}),
    ...(facts.post_quantum ? { post_quantum: facts.post_quantum } : {}),
  };
}

/** The price the read's window opened at: undefined when the read did not ask, null when the coin launched inside the window. */
function windowOpenOf({ activity, facts, mobileMarket }: CoinInputs): string | null | undefined {
  const opening = mobileMarket?.window_open_usd;
  if (opening === undefined) return undefined;
  return facts.launched_ms === null || Number(facts.launched_ms) <= activity.from_ms ? opening : null;
}

/** Never compare a price with itself across a minute it predates, or reach behind launch. */
function minuteComparison(input: CoinInputs, price: ReturnType<typeof settledPriceOf>) {
  const { activity } = input;
  const opening = windowOpenOf(input);
  if (activity.window !== "1m" || opening === undefined) return {};
  return { change_1m_bps: price && price.asOfMs > activity.from_ms && price.asOfMs <= activity.to_ms ? changeBps(price.price, opening) : null };
}

/** The picked 5m or 6h window's open, for the browser to compare each live price with, as it does the hour's. */
function liveWindowOpen(input: CoinInputs): { open_window_usd?: string | null } {
  const opening = windowOpenOf(input);
  return input.activity.window === "1m" || opening === undefined ? {} : { open_window_usd: opening };
}

/** One coin item from its facts, its window and its supply. */
export function coinOf(input: CoinInputs): HomeCoin {
  const { facts, activity, nowMs, supply, totalSupply, mobileMarket } = input;
  const hourStart = nowMs - HOME_WINDOW_MS["1h"];
  const price = settledPriceOf(facts, nowMs);
  const { baselineUntil, openUsd, ...dayChange } = dayChangeOf(facts, price, input.rollingChangeClockMs);
  const circulating = mobileMarket ? supplyOf(supply, mobileMarket.escrowed)?.circulating ?? null : null;
  const hourEligible = facts.launched_ms === null || Number(facts.launched_ms) <= hourStart;
  return {
    presale_id: facts.presale_id,
    coin_type: facts.coin_type,
    ...coinLabel({ coinType: facts.coin_type, symbol: facts.symbol, name: facts.name }),
    icon_url: facts.icon_url || null,
    ...identityMarks(facts),
    decimals: facts.sale_decimals,
    lifecycle: facts.lifecycle,
    venue: facts.venue,
    tradable: isTradable(facts) && (!facts.tracked_pool_only || !isExactPoolCoin(facts.coin_type) || price !== null),
    opened_ms: facts.opened_ms === null ? null : Number(facts.opened_ms),
    launched_ms: facts.launched_ms === null ? null : Number(facts.launched_ms),
    launch_id: facts.launch_id,
    ...(input.includeCurve && curveFieldsOf(facts)),
    quote: { type: facts.quote_type, symbol: facts.quote_symbol, decimals: facts.quote_decimals },
    sale: saleFieldsOf(facts, input.sale?.savers),
    price_usd: price?.price ?? null,
    price_as_of_ms: price?.asOfMs ?? null,
    ...dayChange,
    holders: facts.holders === null ? null : Number(facts.holders),
    holders_as_of_ms: facts.holders_as_of_ms === null ? null : Number(facts.holders_as_of_ms),
    fdv_usd: fdvOf(price?.price ?? null, totalSupply, facts.sale_decimals),
    // An unsettled sale gets no inputs, so the browser never paints a cap from a stray tick.
    ...(input.includeLiveInputs && mobileMarket && !isUnsettled(facts) && {
      live_inputs: {
        ...(price && facts.price_checkpoint != null && { price_checkpoint: Number(facts.price_checkpoint) }),
        total_supply: totalSupply,
        circulating_supply: circulating,
        open_1h_usd: hourEligible ? mobileMarket.open_usd : null,
        open_24h_usd: openUsd,
        ...liveWindowOpen(input),
        ...(baselineUntil !== undefined && { open_24h_until_ms: baselineUntil }),
        baselines_until_ms: (Math.floor(nowMs / PRICE_TIER_SPAN_MS["5m"]) + 1) * PRICE_TIER_SPAN_MS["5m"],
      },
    }),
    ...(mobileMarket && {
      mobile_market: {
        market_cap_usd: fdvOf(price?.price ?? null, circulating, facts.sale_decimals),
        ...minuteComparison(input, price),
        change_1h_bps: price && price.asOfMs > hourStart && hourEligible
          ? changeBps(price.price, mobileMarket.open_usd)
          : null,
      },
    }),
    spark: input.spark,
    activity,
    discussion: { posts: input.posts },
    top_holders: input.top_holders,
    rank: { score: input.score, why: input.sale?.upcoming ? upcomingSaleWhy(input.sale.savers, input.sale.startMs, nowMs) : whyShown(activity, tradeCoverageOf(facts)) },
  };
}

type Candidate = Rankable & Readonly<{
  facts: FactsRow; counts: WindowCountsRow | undefined; marketCapUsd: number | null; netInflow: number; newHolders: number;
  /** A presale not trading yet on Trending with presales: its savers and schedule, for the item. */
  sale?: CandidateSale;
}>;

type CandidateSale = Readonly<{ savers: number; startMs: number | null; upcoming: boolean }>;

/**
 * Holders gained in the window: the count now less the count at its start,
 * 0 when negative. A coin launched inside the window started from none; any
 * other coin without both counts gains 0, never a guess.
 */
export function newHoldersOf(facts: Pick<FactsRow, "holders" | "holders_at_start" | "launched_ms">, span: Pick<HomeSpan, "fromMs">): number {
  if (facts.holders === null) return 0;
  const launchedInWindow = facts.launched_ms !== null && Number(facts.launched_ms) > span.fromMs;
  const start = facts.holders_at_start ?? (launchedInWindow ? "0" : null);
  return start === null ? 0 : Math.max(0, Number(facts.holders) - Number(start));
}

/** The coin's FDV now in USD from its indexed price and supply, as a number for ordering; null without either. */
function fdvNumber(price: string | null, totalSupply: string | null, decimals: number): number | null {
  const fdv = fdvOf(price, totalSupply, decimals);
  return fdv === null ? null : Number(fdv);
}

type RaiseFacts = Pick<FactsRow, "presale_id" | "lifecycle" | "raised" | "raise_target" | "graduation_target" | "quote_decimals" | "quote_price_usd">;

/** A presale not trading yet: upcoming, live, ended or funded (Discover lists one only on Trending with `presales=1`). */
export const isPresaleNotTrading = (facts: Pick<FactsRow, "presale_id" | "lifecycle">) => facts.presale_id !== null && facts.lifecycle !== "migrated";

/** A sale that has not settled: a curve in its opening round (bidders fill a pot before trading), or a presale not trading yet. It shows its round, never a price, cap or FDV. */
export const isUnsettled = (facts: Pick<FactsRow, "presale_id" | "lifecycle" | "curve_lifecycle">) =>
  facts.curve_lifecycle === "opening_round" || isPresaleNotTrading(facts);

/** The coin's observed price, or null while its sale has not settled (`isUnsettled`). */
export const settledPriceOf = (facts: Pick<FactsRow, "presale_id" | "lifecycle" | "curve_lifecycle" | "price_usd" | "price_as_of_ms">, nowMs: number) =>
  isUnsettled(facts) ? null : observedHomePrice(facts.price_usd, facts.price_as_of_ms, nowMs);

/**
 * A Blast coin's raise in USD at the quote's price now: what a trading sale
 * raised, a sale not trading yet's target (a just-opened sale has raised
 * nothing yet; a target of 0 is no target), or the target (quote atoms) a
 * curve had to reach to graduate. Null without a price or a target.
 */
export function raiseUsdOf(facts: RaiseFacts): number | null {
  const target = facts.raise_target === "0" ? null : facts.raise_target;
  const atoms = facts.presale_id === null ? facts.graduation_target : isPresaleNotTrading(facts) ? target : facts.raised;
  return atoms === null ? null : quoteUsd(atoms, facts);
}

type DustCandidate = Pick<Candidate, "marketCapUsd" | "fdvUsd"> & Readonly<{ facts: RaiseFacts & Pick<FactsRow, "tracked_pool_only" | "curve_lifecycle"> }>;

/**
 * Blast dust: a coin whose raise (a sale's, or a curve's graduation target)
 * is under `HOME_DUST_USD`, or whose market cap is under `marketCapFloorUsd`
 * (`HOME_DUST_USD` unless given; a graduated coin's is
 * `HOME_GRADUATED_DUST_USD`). A coin still on its curve is held to its FDV: its
 * market cap leaves out what the curve can never sell, so a new coin would start
 * at the line. Catalog coins are never dust, and a value we cannot compute does
 * not count: unknown is not small.
 */
export function isBlastDust({ facts, marketCapUsd, fdvUsd }: DustCandidate, marketCapFloorUsd: number = HOME_DUST_USD): boolean {
  if (facts.tracked_pool_only) return false;
  const raiseUsd = raiseUsdOf(facts);
  const valueUsd = isFillingCurve(facts) ? fdvUsd : marketCapUsd;
  return (raiseUsd !== null && raiseUsd < HOME_DUST_USD) || (valueUsd != null && valueUsd < marketCapFloorUsd);
}

/** A quote amount (atoms) in USD at the quote's price now; null without a price. */
function quoteUsd(atoms: string, facts: Pick<FactsRow, "quote_decimals" | "quote_price_usd">): number | null {
  if (facts.quote_price_usd === null || !/^(0|[1-9][0-9]*)$/.test(atoms)) return null;
  return Number(atoms) / 10 ** facts.quote_decimals * Number(facts.quote_price_usd);
}

/** A sale's traction (`rank.ts`): its commits in the window (never its claims), its schedule and its savers. */
function saleTractionOf(facts: FactsRow, commits: WindowCountsRow | undefined, window: HomeTrendingWindow): SaleTraction {
  const start = Number(facts.start_ms);
  return {
    // A start of 0 is no schedule (the view reads 0 until the sale opens).
    startMs: facts.lifecycle === "pending" || !(start > 0) ? null : start,
    committers: Number(commits?.participants ?? 0),
    committedUsd: Math.max(0, Number(commits?.volume_usd ?? 0)) || 0,
    latestCommitMs: commits?.latest_ms == null ? null : Number(commits.latest_ms),
    allCommitters: Number(facts.participants) || 0,
    savers: facts.savers ?? 0,
    saversGained: saversGainedIn(facts, window),
  };
}

/**
 * A presale's saver gain over `window`, from the spans the savers view counts (1h, 24h): the widest one
 * inside the window, so a short window never scores a day's saves. 6h counts the last hour's (a floor);
 * 1m and 5m have no span inside them and score none.
 */
export function saversGainedIn(facts: Pick<FactsRow, "savers_1h" | "savers_24h">, window: HomeTrendingWindow): number {
  switch (window) {
    case "24h": return facts.savers_24h ?? 0;
    case "1h":
    case "6h": return facts.savers_1h ?? 0;
    case "1m":
    case "5m": return 0;
  }
}

/**
 * A presale not trading yet as a Trending candidate: its score from its
 * traction (`saleSlots`), its inputs from its commits alone, and, when
 * idle, what it raised in the FDV slot (a low estimate of value, so a quiet
 * sale never beats a real coin; an upcoming sale has raised nothing and
 * goes last).
 */
function saleCandidateOf(facts: FactsRow, counts: WindowCountsRow | undefined, commits: WindowCountsRow | undefined, span: HomeSpan): Candidate {
  const sale = saleTractionOf(facts, commits, span.window);
  const slots = saleSlots(sale, span.window, span.toMs);
  const inputs = rankInputs({ participants: sale.committers, events: Number(commits?.events ?? 0), latest_ms: sale.latestCommitMs, window: span.window, to_ms: span.toMs, volume_usd: sale.committedUsd });
  const raised = quoteUsd(facts.raised, facts);
  return {
    facts,
    counts,
    coinType: facts.coin_type,
    score: scoreOfSlots(slots),
    idle: saleIsIdle(slots),
    netInflow: sale.committedUsd,
    newHolders: sale.committers,
    inputs,
    latestMs: sale.latestCommitMs,
    launchedMs: null,
    holders: null,
    fdvUsd: raised === null || raised === 0 ? null : raised,
    marketCapUsd: null,
    progressBps: null,
    lastTradeMs: null,
    sale: { savers: sale.savers, startMs: sale.startMs, upcoming: sale.startMs === null || sale.startMs > span.toMs },
  };
}

function candidateOf(facts: FactsRow, counts: WindowCountsRow | undefined, span: HomeSpan): Candidate {
  const latestMs = counts?.latest_ms === null || counts?.latest_ms === undefined ? null : Number(counts.latest_ms);
  const inputs = rankInputs({ participants: Number(counts?.participants ?? 0), events: Number(counts?.events ?? 0), latest_ms: latestMs, window: span.window, to_ms: span.toMs, volume_usd: counts?.volume_usd ?? null });
  const holders = facts.holders === null ? null : Number(facts.holders);
  const netInflow = Math.max(0, Number(counts?.net_inflow_usd ?? 0)) || 0;
  const newHolders = newHoldersOf(facts, span);
  const price = settledPriceOf(facts, span.toMs)?.price ?? null;
  const lastTradeMs = counts?.last_trade_ms === null || counts?.last_trade_ms === undefined ? null : Number(counts.last_trade_ms);
  return {
    facts,
    counts,
    coinType: facts.coin_type,
    score: relevanceScore({ inputs, latestMs, holders, netInflow, newHolders }, span.window, span.toMs),
    netInflow,
    newHolders,
    inputs,
    latestMs,
    launchedMs: facts.launched_ms === null ? null : Number(facts.launched_ms),
    holders,
    fdvUsd: fdvNumber(price, facts.total_supply, facts.sale_decimals),
    // As the item's market cap: a curve coin's live supply, a sale's supply less its vesting.
    marketCapUsd: fdvNumber(price, supplyOf(facts.supply ?? facts.total_supply, facts.escrowed)?.circulating ?? null, facts.sale_decimals),
    // Only a curve still filling has a place in the progress order.
    progressBps: isFillingCurve(facts) ? curveOf(facts)?.progress_bps ?? null : null,
    lastTradeMs,
    ...(facts.recently_traded ? { recentlyTraded: true } : {}),
  };
}

export type HomeReadContext = Readonly<{
  nowMs: number;
  /** Activity kinds left out (the trade kinds while trading is hidden, OA-7). */
  hiddenKinds: readonly string[];
  /** The sales' terms, for FDV; null when the projection is not configured. */
  terms: PresaleTermsReader | null;
  trackedPoolMarket?: typeof readTrackedPoolMarket;
  /** Each tracked pool coin's package publish time, its Age. */
  trackedPoolLaunches?: typeof readTrackedPoolLaunches;
  signal?: AbortSignal;
  holderLimit?: number;
  includeMobileMarket?: boolean;
  /** Read each coin's price at the window's start: `minute_change` on 1m, `HOME_WINDOW_OPEN_PARAM` on 5m and 6h. */
  includeWindowOpen?: boolean;
  includePoolLiquidity?: boolean;
  /** With `includePoolLiquidity`, also carry a filling curve's `HomeCoin.curve_liquidity` (`HOME_CURVE_LIQUIDITY_PARAM`). */
  includeCurveLiquidity?: boolean;
  includeRecordedHigh?: boolean;
  includeLiveInputs?: boolean;
  includeRollingChange?: boolean;
  includeDexVolume?: boolean;
  /** Carry `HomeCoin.dex_swaps` (`HOME_DEX_SWAPS_PARAM`); needs `includeDexVolume`, whose read counts them. */
  includeDexSwaps?: boolean;
  /** With `includeDexSwaps`, keep the count's buy/sell split (`HOME_DEX_SIDES_PARAM`). */
  includeDexSides?: boolean;
  /** With `includeDexSwaps`, a 24h read also returns `dex_swaps_1h`. */
  includeDexHour?: boolean;
  /** Carry `HomeCoin.volume_5m` on trading coins (`HOME_RECENT_VOLUME_PARAM`). */
  includeRecentVolume?: boolean;
  /**
   * Runs the hour count and the five-minute volume with the database cancelling each past
   * `HOUR_COUNT_STATEMENT_TIMEOUT_MS`, so one the page stopped waiting for frees its replica connection. Without
   * it neither is read.
   */
  boundedRead?: BoundedRead;
  /** Carry `HomeCoin.curve` and `graduated_ms` (`HOME_CURVE_PARAM`). */
  includeCurve?: boolean;
  includeRecentBuys?: boolean;
  includeRecentBuyUsd?: boolean;
  /** Trending lists presales not trading yet and live curves traded in the window (`HOME_PRESALES_PARAM`, Trending orders only: `isTrendingSort`). */
  includePresales?: boolean;
  /** Seat Trending's paid spots (`HOME_PROMOTED_PARAM`); only while this database has the table (`promotedSpotsRead`). */
  includePromoted?: boolean;
  /** Carry `HomeCoin.trader_stats` on trading coins (`HOME_TRADER_STATS_PARAM`); never while trades are hidden. */
  includeTraderStats?: boolean;
  /** With `includeTraderStats`, also carry `trader_stats.top25_bps` (`HOME_TOP25_PARAM`). */
  includeTop25?: boolean;
  /** With `includeTraderStats`, also carry `trader_stats.launcher` (`HOME_LAUNCHER_PARAM`). */
  includeLauncher?: boolean;
  /** Carry `HomeCoin.past_line` on a coin nobody traded for a day (`HOME_PAST_LINE_PARAM`). */
  includePastLine?: boolean;
  /** Each coin's last good holder health, served when a page's read misses `HOLDER_HEALTH_BUDGET_MS`; without it a miss drops the page's trader stats. */
  holderHealth?: HolderHealthHold;
  /**
   * Take a trading coin's net from blast-infra's per-pool buy/sell sides (`readPoolNets`) when the reader can read
   * them; on by default. `BLAST_HOME_NET_FROM_SIDES=0` turns it off (the old per-trade net), for a blast-infra
   * writer rolled back below 4b54d4b, which keeps the view but leaves its buy side stale on reused slots.
   */
  netFromSides?: boolean;
  /** Each coin's last good net per window, served when a page's pool sides read misses `POOL_SIDES_BUDGET_MS`. */
  poolNets?: PoolNetHold;
}>;

export function trackedPoolPrice(coinType: string, market: TrackedPoolMarket | undefined) {
  const price = market?.price;
  return price && price.asOfMs >= (trackingStarts().get(coinType) ?? 0) ? price : undefined;
}

// A secondary tape may supply historical observations but never the exact market's current mark.
function currentMarketFacts(facts: FactsRow, market: TrackedPoolMarket | undefined): FactsRow {
  if (!facts.tracked_pool_only || !isExactPoolCoin(facts.coin_type)) return facts;
  const mark = trackedPoolPrice(facts.coin_type, market);
  return {
    ...facts,
    price_usd: mark?.priceUsd ?? null,
    price_as_of_ms: mark ? String(mark.asOfMs) : null,
    price_checkpoint: null,
  };
}

function withTrackedPoolMarket(
  coin: HomeCoin,
  market: TrackedPoolMarket | undefined,
  indexedTotal: string | null,
  indexedCirculating: string | null,
): HomeCoin {
  const price = trackedPoolPrice(coin.coin_type, market);
  const priceUsd = coin.price_usd ?? price?.priceUsd ?? null;
  const total = indexedTotal ?? market?.totalSupplyAtoms ?? null;
  const circulating = indexedCirculating ?? market?.circulatingSupplyAtoms ?? null;
  return {
    ...coin,
    price_usd: priceUsd,
    price_as_of_ms: coin.price_as_of_ms ?? price?.asOfMs ?? null,
    fdv_usd: fdvOf(priceUsd, total, coin.decimals),
    ...(coin.mobile_market && {
      mobile_market: {
        ...coin.mobile_market,
        market_cap_usd: fdvOf(priceUsd, circulating, coin.decimals),
      },
    }),
    ...(coin.live_inputs && {
      live_inputs: { ...coin.live_inputs, total_supply: total, circulating_supply: circulating },
    }),
  };
}

/** The pool whose stream carries the coin's `coin_stats`: its curve until it migrates, then its DEX pool. */
export function livePoolKey(facts: Readonly<{ curve_lifecycle?: string | null; launch_id: string | null; venue: string; pool_id: string | null }>): string | null {
  const key = facts.launch_id !== null && facts.curve_lifecycle != null && facts.curve_lifecycle !== "migrated"
    ? `blast_curve:${facts.launch_id}`
    : facts.pool_id === null ? null : `${facts.venue}:${facts.pool_id}`;
  return key !== null && POOL_KEY.test(key) ? key : null;
}

/** Every pool the coin trades or traded in, the live one first: once migrated, its curve too, and every pool a tracked coin trades in. All share one quote coin. */
export function tradedPoolKeys(facts: Parameters<typeof livePoolKey>[0] & Pick<FactsRow, "coin_type">): string[] {
  const live = livePoolKey(facts);
  if (live === null) return [];
  const curve = facts.launch_id !== null && facts.curve_lifecycle === "migrated" ? [`blast_curve:${facts.launch_id}`] : [];
  return [...new Set([live, ...curve, ...indexedPoolCoin(facts.coin_type)?.poolKeys ?? []])];
}

/** Each trading coin's last trades, for a read that asks. Optional: without them a quiet coin keeps its day line. */
function readAskedPastLines(db: ReadableDatabase, trading: readonly FactsRow[], context: HomeReadContext, step: ReadSteps) {
  if (!context.includePastLine) return null;
  return optionalSource("home_past_lines", () => step("past_lines", () => readPastLines(db, trading.map(tradedPoolKeys))), null);
}

/**
 * The page's coins: their previews (the newest participants, a seller kept),
 * their people, their supplies, and each coin assembled. `actors` scopes the
 * previews (everyone, or a viewer's follows).
 */
export async function assembleCoins(
  db: ReadableDatabase,
  input: Readonly<{
    /** The answer these coins go into, for its step timings (`readStep`). */
    read: "home_discover" | "home_coins" | "home_following";
    candidates: readonly Candidate[];
    sides: readonly SideRow[];
    span: HomeSpan;
    bounds: HomeBounds;
    kinds: readonly string[];
    actors: ActorScope;
    scope: HomeActivity["scope"];
    context: HomeReadContext;
    dexVolumes?: ReadonlyMap<string, HomeDexRead>;
    /** The tracked pool snapshot this request already read, if any. */
    trackedMarkets?: TrackedMarkets;
  }>,
): Promise<HomeCoin[]> {
  const { candidates, span, bounds, kinds, actors, context } = input;
  const ids = candidates.map(({ facts }) => facts.presale_id ?? facts.coin_type);
  const presaleIds = candidates.flatMap(({ facts }) => facts.presale_id === null ? [] : [facts.presale_id]);
  const missingSupply = candidates.flatMap(({ facts }) => facts.presale_id !== null && facts.total_supply === null ? [facts.presale_id] : []);
  const trading = candidates.map((candidate) => candidate.facts).filter((facts) => facts.lifecycle === "migrated");
  // A saved price-only coin has a price line and no market here: no holders, volume or trader stats are read for it.
  const markets = trading.filter((facts) => !isPriceOnly(facts));
  const needsTrackedMarket = markets.some((facts) => facts.tracked_pool_only && (
    isExactPoolCoin(facts.coin_type) ||
    facts.total_supply === null ||
    (context.includeMobileMarket && facts.supply === null) ||
    !observedHomePrice(facts.price_usd, facts.price_as_of_ms, context.nowMs)
  ));
  const step = readSteps(input.read, { window: span.window });
  const { terms: termsReader, trackedPoolMarket } = context;
  const trackedMarketRead = input.trackedMarkets ?? (needsTrackedMarket && trackedPoolMarket
    ? optionalSource("tracked_pool_market", () => step("tracked_market", trackedPoolMarket), {})
    : null);
  const sales = input.read === "home_discover" ? selectedScope(candidates.map(({ facts }) => facts), false) : idsScope(ids, input.read === "home_coins");
  const withTraderStats = context.includeTraderStats === true && kinds.includes("trade_buy") && kinds.includes("trade_sell");
  // Every trading row's net counts to the market pipeline's time, at most the activity window's end.
  const netToMs = Math.min(span.toMs, bounds.marketClockMs ?? span.toMs);
  // The pool sides are a per-minute ring, so they cannot count 1m's 10 s slices: a 1m net would cover 0 to 60 s by the
  // clock's second. 1m takes its net from the window's trades instead.
  const poolSidesRead = withTraderStats && span.window !== "1m" && context.netFromSides !== false && context.boundedRead !== undefined
    && bounds.hasPoolSides === true && markets.length > 0;
  const required = Promise.all([
    // The window's activity again, for each coin's newest traders (the first scan is `readSides`).
    step("participants", () => readTopParticipants(db, { span, bounds, kinds, sales, actors }, HOME_PREVIEW_ROWS * 2)),
    step("holders", () => readTopHolders(db, markets, bounds, context.holderLimit)),
    input.dexVolumes ?? (context.includeDexVolume
      ? step("dex_volumes", () => readDexVolumes(db, onDex(markets), span.window, bounds, kinds))
      // Trader stats alone read the DEX for a net past the curve: a failure drops that net, never the page.
      : withTraderStats
        ? optionalSource("home_trader_dex", () => step("dex_volumes", () => readDexVolumes(db, onDex(markets), span.window, bounds, kinds)), null)
        : null),
  ]);
  // Asked for after the required reads and awaited after all the page's others, so the longest of these waits runs
  // beside them, never on top of them. None of them rejects.
  const optional = Promise.all([
    // A day read also counts the last hour's swaps, so Trending's hour column can tell a traded hour from a quiet one.
    asksHourSwaps(context, span.window) ? shortVolumes(context, onDex(markets), "1h", bounds, kinds, step) : null,
    // Live curves too: a short volume is their curve trades, as on the app Home.
    context.includeRecentVolume ? shortVolumes(context, markets, "5m", bounds, kinds, step) : null,
    // Optional and bounded, on its own connection: a slow or failed read serves each coin's held stats, or drops
    // them (Trending then waits for the live frames as before), never the page or the transaction the rest of it reads in.
    withTraderStats && context.boundedRead && markets.length > 0
      ? holderHealthWithin(context.holderHealth, markets, (startBy) => step("holder_health", () => context.boundedRead!(HOLDER_HEALTH_STATEMENT_TIMEOUT_MS, (healthDb) => readHolderHealth(healthDb, markets, bounds), startBy)), HOLDER_HEALTH_BUDGET_MS, bounds.marketCheckpoint, HOLDER_HEALTH_COLD_BUDGET_MS)
      : null,
    // Beside the holder health and within its budget, on its own connection: a slow or failed read leaves the
    // page's nets unknown (the web holds its last), never the page.
    poolSidesRead
      ? poolNetsWithin(context.poolNets, span.window, markets.map((facts) => facts.coin_type), netToMs, () => step("pool_sides", () => context.boundedRead!(POOL_SIDES_STATEMENT_TIMEOUT_MS, (sidesDb) => readPoolNets(sidesDb, markets.map((facts) => facts.coin_type), span.window, netToMs))), POOL_SIDES_BUDGET_MS, POOL_SIDES_COLD_BUDGET_MS)
      : undefined,
  ]);
  const [grouped, holders, dexVolumes] = await required;
  const holderAccounts = [...holders.values()].flat().flatMap((row) => (row.account_id === null ? [] : [row.account_id]));
  const [people, supplies, posts, sparks, pastLines, mobileMarket, trackedMarkets] = await Promise.all([
    step("people", () => readPeople(db, [...grouped.flatMap((row) => (row.account_id === null ? [] : [row.account_id])), ...holderAccounts])),
    termsReader ? step("supplies", () => readSupplies(termsReader, missingSupply, context.signal)) : null,
    step("posts", () => readDiscussionCounts(db, presaleIds)),
    step("sparks", () => readSparks(db, trading, context.nowMs)),
    readAskedPastLines(db, trading, context, step),
    context.includeMobileMarket ? step("mobile_market", () => readMobileMarket(db, trading, context.nowMs - HOME_WINDOW_MS["1h"], context.includeWindowOpen ? span.fromMs : undefined)) : null,
    trackedMarketRead,
  ]);
  const [hourSwaps, recentVolumes, holderHealth, poolNets] = await optional;
  const candidateIds = new Set(ids);
  const sides = input.sides.filter((row) => candidateIds.has(row.sale));
  const perSale = participantsBySale(grouped, sides, people);
  return candidates.map((candidate) => {
    const id = candidate.facts.presale_id ?? candidate.facts.coin_type;
    const activity = activityOf({
      scope: input.scope,
      window: span.window,
      fromMs: span.fromMs,
      toMs: span.toMs,
      counts: candidate.counts,
      sides: sides.filter((row) => row.sale === id),
      preview: previewOf(perSale.get(id) ?? []).map((participant) =>
        actors.kind === "followed" && participant.actor.type === "account" ? { ...participant, relation: "followed" as const } : participant),
    });
    const terms = supplies?.get(id);
    const totalSupply = candidate.facts.presale_id === null
      ? candidate.facts.total_supply
      : presaleTotalSupply(candidate.facts.total_supply, terms);
    const supply = candidate.facts.supply ?? totalSupply ?? terms?.supply.total ?? null;
    const trackedMarket = candidate.facts.tracked_pool_only && !isPriceOnly(candidate.facts) ? trackedMarkets?.[candidate.coinType] : undefined;
    const facts = currentMarketFacts(candidate.facts, trackedMarket);
    const indexed = coinOf({
      facts, activity, score: candidate.score, nowMs: context.nowMs, supply, totalSupply, posts: posts.get(id) ?? 0, spark: sparks.get(id) ?? [],
      // A tracked pool coin's live supply is the node's, as for its market cap.
      top_holders: topHoldersOf(holders.get(candidate.facts.coin_type) ?? [], supply ?? trackedMarket?.circulatingSupplyAtoms ?? null, people.identities),
      mobileMarket: mobileMarket?.get(id),
      includeLiveInputs: context.includeLiveInputs,
      includeCurve: context.includeCurve,
      rollingChangeClockMs: context.includeRollingChange ? bounds.clockMs : undefined,
      sale: candidate.sale,
    });
    const priced = candidate.facts.tracked_pool_only
      ? withTrackedPoolMarket(indexed, trackedMarket, totalSupply, candidate.facts.supply)
      : indexed;
    const coin = { ...priced, ...discoverPastLineOf(pastLines, livePoolKey(candidate.facts), priced, candidate.lastTradeMs ?? 0, bounds.clockMs) };
    const dex = dexVolumes?.get(candidate.coinType);
    // Swaps carry a side but the stats-only DEX read failed: the classified trades would understate the net.
    const dexUnread = withTraderStats && dexVolumes === null && bounds.hasDexTradeSides === true;
    const hour = hourSwaps?.get(candidate.coinType);
    // A tracked pool coin's supply comes only from optional node reads: one that failed takes the coin's last good supply.
    const knownSupply = supply ?? trackedMarket?.circulatingSupplyAtoms ?? null;
    const statsSupply = withTraderStats && context.holderHealth && candidate.facts.lifecycle === "migrated" ? context.holderHealth.supply(candidate.facts.coin_type, knownSupply) : knownSupply;
    const traderStats = rowTraderStats(holderHealth, candidate.facts, statsSupply, sides.filter((row) => row.sale === id), dex, netToMs, dexUnread, poolNets, { top25: context.includeTop25 === true, launcher: context.includeLauncher === true });
    const recent = recentVolumes?.get(candidate.coinType);
    return {
      ...coin,
      ...dexFieldsOf(dex, hour, context, Boolean(candidate.sale)),
      ...(recent && { volume_5m: recentVolumeOf(recent) }),
      ...(traderStats && { trader_stats: traderStats }),
    };
  });
}

/**
 * Ours, not the database's: how long a Discover page (an autocommit read, one connection per query) waits for the
 * optional hour count, and for the five-minute volume; both run beside its other reads. Never set inside one
 * transaction, where queries run in turn and a late count would still hold the rest. The
 * count is an aggregate over the page's pools; when it is slow, the day page ships without it (the hour
 * column then shows nothing for those coins) rather than holding Trending back. Nothing is held for it, and at 250 ms
 * 12 of 29 sampled counts were cut off (2026-12-23), each a blank hour column for that page's 10 s and more.
 */
export const HOUR_COUNT_BUDGET_MS = 1_000;

/** Ours: the database cancels a running hour count here. One that started late in its page's wait can outlast it by that long, so only one runs at a time (`shortVolumes`). The five-minute volume's too. */
export const HOUR_COUNT_STATEMENT_TIMEOUT_MS = 1_050;

/** The volumes a page asks for beside its own window's. One read of each runs at a time in this process, so slow ones hold at most one of the replica's connections each. */
const SHORT_VOLUMES = {
  "1h": { source: "home_dex_swaps_1h", step: "dex_swaps_1h", slot: createSemaphore(1) },
  "5m": { source: "home_volume_5m", step: "volume_5m", slot: createSemaphore(1) },
} as const;

/** Whether the page asks for each coin's swaps of the last hour, beside its day's. */
function asksHourSwaps(context: HomeReadContext, window: HomeSpan["window"]): boolean {
  return window === "24h" && Boolean(context.includeDexSwaps && context.includeDexHour && context.includeDexVolume);
}

type BoundedSource = Readonly<{ source: string; step: string; slot: Semaphore }>;

/**
 * An optional read on a connection of its own: a failed or slow one gives `undefined`, which drops its field (the figure
 * then says nothing), never the page. Past the budget one that still waits never starts, and the database cancels one that runs.
 */
export function optionalBoundedRead<Value>(
  { source, step: name, slot }: BoundedSource, boundedRead: BoundedRead, step: ReadSteps, read: (db: ReadableDatabase, lapsed: AbortSignal) => Promise<Value>,
): Promise<Value | undefined> {
  const inTurn = async (lapsed: AbortSignal) => {
    const release = await slot.acquire(HOUR_COUNT_BUDGET_MS).catch((error: unknown) => {
      throw error instanceof SemaphoreTimeoutError ? new BudgetLapsed(`${source}: waited out its budget behind another read`) : error;
    });
    try {
      return await boundedRead(HOUR_COUNT_STATEMENT_TIMEOUT_MS, (db) => read(db, lapsed), lapsed);
    } finally {
      release();
    }
  };
  return withinBudget(source, (lapsed) => optionalSource(source, () => step(name, () => inTurn(lapsed)), undefined), HOUR_COUNT_BUDGET_MS, undefined);
}

async function shortVolumes(
  { boundedRead }: Pick<HomeReadContext, "boundedRead">,
  coins: Parameters<typeof readDexVolumes>[1],
  window: keyof typeof SHORT_VOLUMES,
  bounds: HomeBounds,
  kinds: readonly string[],
  step: ReadSteps,
): Promise<ReadonlyMap<string, HomeDexRead> | undefined> {
  if (!boundedRead || !hasDexVolumeRead(coins, window, bounds, kinds)) return undefined;
  return optionalBoundedRead(SHORT_VOLUMES[window], boundedRead, step, (db) => readDexVolumes(db, coins, window, bounds, kinds));
}

/**
 * One read in its own short transaction whose statements the database cancels past `statementTimeoutMs`. A read
 * still waiting for a connection when `startBy` aborts never starts, so a page's late work does not take one.
 */
export type BoundedRead = <Value>(statementTimeoutMs: number, read: (db: ReadableDatabase) => Promise<Value>, startBy?: AbortSignal) => Promise<Value>;

/**
 * A trading row's `trader_stats` when the read asked for them and the holder health read answered.
 * Its net is its pools' buy and sell sides (`readPoolNets`), curve and DEX alike, wherever blast-infra wrote a pool
 * of the coin; when that read missed, each coin's held net, else unknown. `poolNets` is undefined when the reader
 * has no such view or the read is off. Without one, a filling curve's net is its own trades; past the curve it is the curve's part of
 * the window plus every Cetus and Bluefin swap when the swaps carry their direction, else the coin's classified trades.
 */
function rowTraderStats(health: ReadonlyMap<string, HolderHealthRow> | null, facts: FactsRow, supply: string | null, sides: readonly SideRow[], dex: HomeDexRead | undefined, toMs: number, dexUnread: boolean, poolNets: Readonly<{ answered: boolean; nets: ReadonlyMap<string, CoinNet> }> | undefined, fields: TraderStatsFields): HomeTraderStats | undefined {
  if (!health || facts.lifecycle !== "migrated" || isPriceOnly(facts)) return undefined;
  const row = health.get(facts.coin_type);
  const stats = (netUsd: string | null, asOfMs: number) => knownTraderStatsOf(row, supply, netUsd, asOfMs, fields);
  const pooled = poolNets?.nets.get(facts.coin_type);
  if (pooled) return stats(pooled.netUsd, pooled.asOfMs);
  if (poolNets && !poolNets.answered) return stats(null, toMs);
  if (isFillingCurve(facts)) return stats(sidesNetUsd(sides), toMs);
  // A swap-sided net stands, unknown included: the classified trades stand in only where the swaps carry no side.
  if (dex?.netUsd !== undefined) return stats(dex.netUsd, dex.swaps.to_ms);
  if (dexUnread) return stats(null, toMs);
  return stats(classifiedNetUsd(sides, dex), toMs);
}

/**
 * A coin past its curve whose swaps carry no direction: its net from its classified trades. With no classified
 * trade, a zero needs the DEX read to prove a quiet window (no swaps counted); otherwise it is unknown.
 */
function classifiedNetUsd(sides: readonly SideRow[], dex: HomeDexRead | undefined): string | null {
  const traded = sides.some((row) => (row.kind === "trade_buy" || row.kind === "trade_sell") && Number(row.n) > 0);
  return traded || dex?.swaps.count === 0 ? sidesNetUsd(sides) : null;
}

/** A coin's DEX volume, and the swap counts its reader asked for (none for a sale: its row counts the sale, not the pool). */
function dexFieldsOf(dex: HomeDexRead | undefined, hour: HomeDexRead | undefined, context: Pick<HomeReadContext, "includeDexVolume" | "includeDexSwaps" | "includeDexSides" | "includeDexHour">, sale: boolean) {
  const counts = context.includeDexSwaps && !sale;
  // The hour can be covered while the day is not yet (coverage restarted within the day).
  return {
    // A read made only for trader stats keeps its volume off the wire.
    ...(dex && context.includeDexVolume && { dex_volume: dex.volume }),
    ...(counts && dex && { dex_swaps: dexSwapsForReader(dex.swaps, context.includeDexSides) }),
    ...(counts && context.includeDexHour && hour && { dex_swaps_1h: dexSwapsForReader(hour.swaps, false) }),
  };
}

/** A reader that did not ask for the split gets the count alone. */
function dexSwapsForReader(swaps: HomeDexRead["swaps"], includeSides?: boolean): HomeDexRead["swaps"] {
  if (includeSides || swaps.sides === undefined) return swaps;
  const { scope, count, market_checkpoint, to_ms } = swaps;
  return { scope, count, market_checkpoint, to_ms };
}

/**
 * Each trading coin's 24 h USD price line, keyed by sale: the prices
 * module's bounded reads (two statements for any number of coins), the
 * line empty for a coin without two points. A presale has no line.
 */
async function readSparks(db: ReadableDatabase, facts: readonly FactsRow[], clockMs: number): Promise<ReadonlyMap<string, readonly PricePoint[]>> {
  if (facts.length === 0) return new Map();
  const keys = facts.map((row) => ({
    presaleId: row.presale_id,
    coinType: row.coin_type,
    launchedMs: row.launched_ms === null ? null : Number(row.launched_ms),
    trackingStartMs: trackingStarts().get(row.coin_type),
  }));
  const histories = await readPriceHistories(db, keys, { window: "24h", clockMs, points: HOME_SPARK_POINTS });
  return new Map(histories.map((history) => [history.presale_id ?? history.coin_type, history.points]));
}

/** One confirmed amount per returned coin, with its actual quote asset and its dollar value when priced. */
function recentPageBuys(sides: readonly SideRow[], coins: readonly HomeCoin[], withUsd: boolean): HomeRecentBuy[] {
  const page = new Set(coins.map(coin => coin.presale_id ?? coin.coin_type));
  const buys = new Map<string, HomeRecentBuy>();
  for (const row of sides) {
    if (!row.recent_buy || !page.has(row.sale)) continue;
    const [timestamp, checkpoint, tx, event, part, atoms, usd] = row.recent_buy;
    const asset = quoteAssetOf(row.quote_type, row);
    if (!asset.symbol || asset.decimals === null || !/^[1-9][0-9]{0,19}$/.test(atoms)) continue;
    const id = `${checkpoint}:${tx}:${event}:${part}`;
    const occurred = Number(timestamp);
    const previous = buys.get(row.sale);
    if (previous && (previous.occurred_at_ms > occurred ||
      (previous.occurred_at_ms === occurred && compareEventCursors(id, previous.activity_id) <= 0))) continue;
    buys.set(row.sale, {
      coin_key: row.sale,
      activity_id: id,
      occurred_at_ms: occurred,
      quote_atoms: atoms,
      quote_symbol: asset.symbol,
      quote_decimals: asset.decimals,
      // Digits only: a NaN or Infinity value would fail the page's strict schema.
      ...(withUsd && usd !== null && /^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(usd) && { usd }),
    });
  }
  return [...buys.values()];
}

/**
 * Idle coins order by FDV and Graduated by market cap (`rank.ts`); a catalog
 * coin's supply lives outside the chain views, so those orders read the
 * shared tracked pool snapshot (one process-cached read for every catalog
 * coin), with the same fallbacks as the item (`withTrackedPoolMarket`).
 */
async function withTrackedMarket(candidates: readonly Candidate[], context: HomeReadContext, step: ReadSteps): Promise<{ candidates: readonly Candidate[]; markets?: TrackedMarkets }> {
  const lacks = (candidate: Candidate) => candidate.facts.tracked_pool_only && (candidate.fdvUsd === null || candidate.marketCapUsd === null);
  if (!candidates.some(lacks) || !context.trackedPoolMarket) return { candidates };
  const trackedPoolMarket = context.trackedPoolMarket;
  const markets = await optionalSource("tracked_pool_market", () => step("base_tracked_market", trackedPoolMarket), {});
  return { markets, candidates: candidates.map((candidate) => {
    const market = lacks(candidate) ? markets[candidate.coinType] : undefined;
    if (!market) return candidate;
    const { facts } = candidate;
    const price = observedHomePrice(facts.price_usd, facts.price_as_of_ms, context.nowMs)?.price ?? trackedPoolPrice(candidate.coinType, market)?.priceUsd ?? null;
    return {
      ...candidate,
      fdvUsd: candidate.fdvUsd ?? fdvNumber(price, facts.total_supply ?? market.totalSupplyAtoms ?? null, facts.sale_decimals),
      marketCapUsd: candidate.marketCapUsd ?? fdvNumber(price, facts.supply ?? market.circulatingSupplyAtoms ?? null, facts.sale_decimals),
    };
  }) };
}

/**
 * Everything a Discover page needs that does not depend on its sort, filters
 * or page: the window's facts, sides, counts and every non-dust candidate,
 * already scored (DEX volume and tracked FDV folded in). Switching between
 * Trending, Volume, New and Held reuses one of these per window instead of
 * reading the window again, so a switch costs one in-memory sort plus the
 * page's own details.
 */
export type HomeDiscoverBase = Readonly<{
  asOf: NonNullable<Awaited<ReturnType<typeof readAsOf>>>;
  bounds: HomeBounds;
  span: HomeSpan;
  kinds: readonly string[];
  sides: readonly SideRow[];
  candidates: readonly Candidate[];
  dexVolumes?: ReadonlyMap<string, HomeDexRead>;
  trackedMarkets?: TrackedMarkets;
  /** The coins with a paid spot now, earliest payer first; empty unless `includePromoted`. */
  promotions: readonly LivePromotion[];
}>;

/**
 * Which coins a {@link HomeDiscoverBase} holds: Graduating reads its
 * bounded curves alone (`homeClosestCurveSources`), New its newest launches
 * (`homeNewCoinSources`); every other stage, the whole list.
 */
const baseSetOf = (stage: HomeBaseStage) => (stage === "almost" || stage === "new" || isFillingBase(stage) ? stage : "all");
/** The curves the app Home picks New and Bonding from (`HOME_LANE_CURVE_SOURCES`). Its number changes with their rules: copies of two releases share the facts. */
export const LANE_CURVES_BASE = "app_lanes_2";
/** Every curve still filling: what a filtered app Home picks them from instead, whatever the filters. */
export const FILLING_CURVES_BASE = "app_filling";
type FillingBase = typeof LANE_CURVES_BASE | typeof FILLING_CURVES_BASE;
export type HomeBaseStage = HomeStage | FillingBase;
const isFillingBase = (stage: HomeBaseStage): stage is FillingBase => stage === LANE_CURVES_BASE || stage === FILLING_CURVES_BASE;
/** Presales, and live curves traded in the window, join the whole list only: the Graduating curves never hold one. */
const basePresales = (stage: HomeBaseStage, context: HomeReadContext) => baseSetOf(stage) === "all" && Boolean(context.includePresales);

/** The key a {@link HomeDiscoverBase} is shared under: only what changes its contents. */
export function homeDiscoverBaseKey(window: HomeTrendingWindow, stage: HomeBaseStage, context: HomeReadContext): string {
  return JSON.stringify([window, baseSetOf(stage), context.hiddenKinds, Boolean(context.includeDexVolume), Boolean(context.includeRecentBuys),
    // The facts read's prices change with these (`factsSql`).
    Boolean(context.includeLiveInputs), Boolean(context.includeRollingChange), basePresales(stage, context),
    // Paid coins join the candidates. Every other key stays as it was.
    ...(context.includePromoted ? ["promoted"] : [])]);
}

/** The window's bounds and the watermark; a missing watermark fails inside the timed step, so it logs as a failure. */
async function readBoundsAndAsOf(db: ReadableDatabase, nowMs: number): Promise<readonly [HomeBounds, NonNullable<Awaited<ReturnType<typeof readAsOf>>>]> {
  const [bounds, asOf] = await Promise.all([readHomeBounds(db, nowMs), readAsOf(db)]);
  if (!asOf) throw new SocialRouteError("service_unavailable");
  return [bounds, asOf];
}

function discoverScope(window: HomeTrendingWindow, stage: HomeBaseStage, context: HomeReadContext, kinds: readonly string[], bounds: HomeBounds) {
  const span = homeSpan(window, bounds);
  const tradeKinds = kinds.filter((kind) => kind === "trade_buy" || kind === "trade_sell");
  const scope: SaleScope = {
    kind: "discover",
    // Graduating ranks the curves traded in the last 24 hours first, whatever the window.
    ...(baseSetOf(stage) === "almost" ? { almost: { fromMs: bounds.clockMs - HOME_WINDOW_MS["24h"], toMs: bounds.clockMs, marketCheckpoint: bounds.marketCheckpoint, kinds: tradeKinds } } : {}),
    // New's widest age: the age filter then narrows the same base (`passesFilters`).
    ...(stage === "new" ? { launched: { fromMs: bounds.clockMs - HOME_NEW_SPAN_MS } } : {}),
    ...(isFillingBase(stage) ? { filling: stage === LANE_CURVES_BASE ? "lanes" as const : "all" as const } : {}),
    ...(basePresales(stage, context) ? {
      presales: { clockMs: bounds.clockMs, fromMs: span.fromMs },
      // Live curves join Trending only once traded in the window, so the per-coin reads stay off the idle thousand (#71).
      ...(tradeKinds.length > 0 ? { curves: { fromMs: span.fromMs, toMs: span.toMs, marketCheckpoint: bounds.marketCheckpoint, kinds: tradeKinds } } : {}),
    } : {}),
  };
  return { span, scope };
}

export async function readHomeDiscoverBase(
  db: ReadableDatabase,
  window: HomeTrendingWindow,
  stage: HomeBaseStage,
  context: HomeReadContext,
  cache?: DiscoverSharing,
): Promise<HomeDiscoverBase> {
  const labels = { window, set: baseSetOf(stage), presales: basePresales(stage, context) };
  const step = readSteps("home_discover", labels);
  const kinds = visibleKinds(context.hiddenKinds);
  // The first scan of the window's activity (assembleCoins scans it again for the page's traders).
  const sidesOf = ({ bounds, window, requestMs }: DiscoverSnapshot, sales: SaleScope) =>
    step("sides", () => readSides(db, { span: homeSpan(window, bounds), bounds, kinds, sales, actors: { kind: "everyone" } },
      context.includeRecentBuys ? requestMs - HOME_RECENT_BUY_MS : undefined));
  // Started before the facts, so the list does not wait for the paid spots after it. A failed read costs the spots, never Home.
  const promotions = context.includePromoted ? readPaidSpots(db, context.nowMs, cache, step) : Promise.resolve([]);
  const load = async () => {
    const [bounds, asOf] = await step("bounds", () => readBoundsAndAsOf(db, context.nowMs));
    const snapshot = {
      window,
      bounds,
      asOf,
      requestMs: context.nowMs,
    };
    const { span, scope } = discoverScope(window, stage, context, kinds, bounds);
    return { snapshot, facts: await step("facts", () => readCoinFacts(db, scope, span, context)) };
  };
  // The list is shared without the paid coins it leaves out: it is then the 24-hour ranking's own (`readDiscoverRankSource`).
  const listKey = homeDiscoverBaseKey(window, stage, { ...context, includePromoted: false });
  const { snapshot, facts: listed } = cache ? await readDiscoverFacts(cache, listKey, load) : await load();
  const paid = await readUnlistedPaidFacts(db, listKey, snapshot, listed, await promotions, context, step, cache);
  const facts = paid.size === 0 ? listed : new Map([...listed, ...paid]);
  // The activity of every coin, dust included, from the facts just read. Finding the same coins again from
  // their sources took this read 120 ms for a few rows; from the facts it takes 3 (production, 2026-12-31).
  const sides = await sidesOf(snapshot, selectedScope(facts.values(), baseSetOf(stage) !== "all"));
  const { asOf, bounds } = snapshot;
  const span = homeSpan(window, bounds);
  const counts = countsOf(sides);
  // A sale not trading yet scores its commits only: a claim is a refund or a payout, never traction.
  const commits = context.includePresales ? countsOf(sides.filter((row) => row.kind === "presale_commit")) : null;
  const live = [...facts.values()]
    // Public Discover already hides Test SUI launches. Filter before ranking and pagination
    // so the HTTP totals and live snapshot reflect the rows people can see.
    .filter(row => createQuoteOf(row.quote_type)?.quote_type !== CREATE_TEST_SUI_QUOTE_TYPE)
    .map((row) => {
      const id = row.presale_id ?? row.coin_type;
      return commits && isPresaleNotTrading(row) ? saleCandidateOf(row, counts.get(id), commits.get(id), span) : candidateOf(row, counts.get(id), span);
    })
    // A fresh curve starts under the dust line, so New keeps its live curves; a sale still needs the line, and a graduated coin's market cap its lower one.
    .filter((candidate) => ((stage === "new" || isFillingBase(stage)) && ["live", "migration_ready"].includes(candidate.facts.curve_lifecycle ?? ""))
      || !isBlastDust(candidate, isGraduated(candidate.facts) ? HOME_GRADUATED_DUST_USD : HOME_DUST_USD));
  const volumesOf = (rows: readonly FactsRow[]) => step("base_dex_volumes", () =>
    readDexVolumes(db, onDex(rows.filter((row) => !isPresaleNotTrading(row))), span.window, bounds, kinds, (key, read) => sharedAnswer(cache, key, read)));
  const shown = live.map((candidate) => candidate.facts);
  const [{ candidates, markets: trackedMarkets }, listedVolumes, paidVolumes] = await Promise.all([
    withTrackedMarket(live, { ...context, nowMs: snapshot.requestMs }, step),
    // Apart, so the listed coins' read is the same one with and without paid coins.
    context.includeDexVolume ? volumesOf(paid.size === 0 ? shown : shown.filter((row) => !paid.has(row.presale_id ?? row.coin_type))) : undefined,
    context.includeDexVolume && paid.size > 0 ? volumesOf(shown.filter((row) => paid.has(row.presale_id ?? row.coin_type))) : undefined,
  ]);
  const dexVolumes = listedVolumes && paidVolumes ? new Map([...listedVolumes, ...paidVolumes]) : listedVolumes;
  // Volume (and Relevant, which weighs it) ranks by the same aggregate the cell shows.
  const scored = candidates.map((candidate) => {
    const volume = dexVolumes?.get(candidate.coinType)?.volume;
    // A sale not trading yet keeps its sale score, even if its coin type has DEX volume.
    if (!volume || candidate.sale) return candidate;
    const inputs = { ...candidate.inputs, volume: Number(volume.usd ?? 0) };
    return { ...candidate, inputs, score: relevanceScore({ ...candidate, inputs }, span.window, span.toMs) };
  });
  return { asOf, bounds, span, kinds, sides, candidates: scored, dexVolumes, trackedMarkets, promotions: await promotions };
}

/**
 * The paid spots live now, one read for the fleet per `SHARED_READ_TTL_MS`. The
 * clock is the request's, not the indexer's: we wrote these rows ourselves, so
 * indexer lag must not hold a day back or let an ended one stay.
 */
function readPaidSpots(db: ReadableDatabase, nowMs: number, cache: DiscoverSharing | undefined, step: ReadSteps): Promise<readonly LivePromotion[]> {
  const load = () => step("promoted", () => readLivePromotions(db, new Date(nowMs)));
  // The list is as old as its oldest part, and another process may have read these before the facts.
  return optionalSource("home_promoted", () => sharedLoad(cache?.shared, "home.promoted:v2", load, cache?.now)((readAtMs) => cache?.readAt?.(readAtMs)), []);
}

/**
 * The facts of the paid coins Trending's own source leaves out. It lists only
 * the curves traded in the window, and a quiet coin is exactly the kind that
 * buys a spot, so without this its buyer would pay and be shown nowhere. A
 * presale the source leaves out was cancelled or is over: it stays out.
 */
async function readUnlistedPaidFacts(
  db: ReadableDatabase,
  listKey: string,
  snapshot: DiscoverSnapshot,
  listed: ReadonlyMap<string, FactsRow>,
  promotions: readonly LivePromotion[],
  context: HomeReadContext,
  step: ReadSteps,
  cache?: DiscoverSharing,
): Promise<ReadonlyMap<string, FactsRow>> {
  const missing = promotions.map(({ coinKey }) => coinKey).filter((key) => !listed.has(key));
  if (missing.length === 0) return new Map();
  const facts = await optionalSource("home_promoted_facts", () => readPaidFacts(cache, listKey, snapshot, missing,
    () => step("promoted_facts", () => readCoinFacts(db, idsScope(missing), homeSpan(snapshot.window, snapshot.bounds), context))), new Map<string, FactsRow>());
  return new Map([...facts].filter(([, row]) => !isPresaleNotTrading(row)));
}

/** Select from every candidate before projecting the HTTP page or its compact shadow. */
type DiscoverCandidates = Pick<HomeDiscoverBase, "candidates" | "bounds" | "dexVolumes"> & Partial<Pick<HomeDiscoverBase, "promotions">>;
export function selectHomeDiscoverPage(base: DiscoverCandidates, query: DiscoverQuery, cursor: HomeCursor | null) {
  return pageOf(eligibleForPage(base, query), query.sort, cursor, query.limit, query.page);
}

function eligibleForPage(
  { candidates, bounds, dexVolumes, promotions = [] }: DiscoverCandidates,
  query: DiscoverQuery,
) {
  const paid = new Set(promotions.map(({ coinKey }) => coinKey));
  return candidates.filter((candidate) => {
    if (query.communityOnly && !isCommunityMarket(candidate.coinType)) return false;
    // Only a covered window proves zero. Keep presales, unknown counts and unpriced swaps, and a paid coin: it was sold a spot, not a trade count.
    if (query.hideZeroTrades && !candidate.sale && !paid.has(coinKeyOf(candidate)) && dexVolumes?.get(candidate.coinType)?.swaps.count === 0) return false;
    return passesFilters(query, {
      participants: candidate.inputs.breadth,
      launchedMs: candidate.launchedMs,
      // A sale not trading yet has its venue already, but nothing to trade there.
      tradable: isTradable(candidate.facts),
      knownDeployer: isKnownDeployer(candidate.facts),
      graduated: isGraduated(candidate.facts),
      progressBps: candidate.progressBps ?? null,
      nowMs: bounds.clockMs,
    });
  });
}

/** The key Home and a paid spot know a coin by: its presale, else its coin type. */
const coinKeyOf = ({ facts }: Candidate) => facts.presale_id ?? facts.coin_type;

/**
 * Whether a query is the list the paid spots are sold on: Trending over every
 * stage, with no filter. A trader who sorts, filters or opens one lane asked for
 * an order of their own, and money never overrides it. Its first page has to hold
 * every paid spot, so each is read together with the end its tag needs.
 */
export function takesPaidSpots(query: DiscoverQuery): boolean {
  return query.limit >= PROMOTED_TOP && query.sort === "trending" && query.stage === "all" && query.minParticipants === 0 && query.age === "all" && !query.tradable && !query.knownDeployer;
}

/** The page's coins with each paid spot's end. `start` is the first row's place in the whole order; first place is always earned, so it never carries one. */
function withPaidSpots(coins: readonly HomeCoin[], start: number, untilByCoinType: ReadonlyMap<string, number>): readonly HomeCoin[] {
  if (untilByCoinType.size === 0) return coins;
  return coins.map((coin, index) => {
    const place = start + index + 1;
    const until = place > 1 && place <= PROMOTED_TOP ? untilByCoinType.get(coin.coin_type) : undefined;
    return until === undefined ? coin : { ...coin, promoted_until_ms: until };
  });
}

const localTrendingPages = createTrendingPages();

/**
 * One Discover page (contract in `contracts/home.ts`), from a shared window
 * read when one is given. Malformed cursors fail before any read starts.
 */
export async function readHomeDiscover(db: ReadableDatabase, query: DiscoverQuery, context: HomeReadContext, base?: () => Promise<HomeDiscoverBase>, trendingPages = localTrendingPages): Promise<HomeCoinsPage> {
  const position = query.sort === "trending" ? trendingPosition(query.cursor) : null;
  const cursor = query.cursor === null || position ? null : decodeHomeCursor(query.cursor, query.sort);
  const { asOf, bounds, span, kinds, sides, candidates, dexVolumes, trackedMarkets, promotions } = await (base ? base() : readHomeDiscoverBase(db, query.window, query.stage, context));
  const eligible = eligibleForPage({ candidates, bounds, dexVolumes, promotions }, query);
  // The dust line a coin had to pass to be sold a spot holds while it runs, for a graduated coin too: under it, the coin keeps only the place it earns.
  const seatable = promotions.length === 0 ? [] : eligible.filter((candidate) => !isBlastDust(candidate));
  const coinTypes = new Map(seatable.map((candidate) => [coinKeyOf(candidate), candidate.coinType]));
  // Earliest payer first, the order the spots are filled in.
  const paidUntil = new Map(promotions.flatMap(({ coinKey, endsAtMs }) => {
    const coinType = coinTypes.get(coinKey);
    return coinType === undefined ? [] : [[coinType, endsAtMs] as const];
  }));
  const { page, start, nextCursor, pageNumber, pages, total, ranked } = query.sort === "trending" && !cursor
    ? await trendingPages(
      eligible, query, homeDiscoverBaseKey(query.window, query.stage, context), position,
      candidate => {
        const market = candidate.facts.tracked_pool_only ? trackedMarkets?.[candidate.coinType] : undefined;
        const facts = currentMarketFacts(candidate.facts, market);
        return dayChangeOf(facts, settledPriceOf(facts, context.nowMs), context.includeRollingChange ? bounds.clockMs : undefined).change_24h_bps;
      },
      [...paidUntil.keys()],
    )
    // An old keyset's page seats no paid coin, so it marks none.
    : { start: undefined, ...pageOf(eligible, query.sort, cursor, query.limit, query.page) };
  const [rows, liquidity] = await Promise.all([
    readStep("home_discover", "assemble", () => assembleCoins(db, { read: "home_discover", candidates: page, sides, span, bounds, kinds, actors: { kind: "everyone" }, scope: "pool", context, dexVolumes, trackedMarkets }), { window: query.window }),
    // Reserves are a pool's latest row only, and the base may be older than it: bound by the base's checkpoint, a coin
    // that just traded would lose its figure. So they are read as of now.
    context.includePoolLiquidity
      ? readCoinLiquidity(db, page.map(({ facts }) => facts), { marketCheckpoint: Number.MAX_SAFE_INTEGER, marketClockMs: context.nowMs }, context)
      : undefined,
  ]);
  const assembled = liquidity ? rows.map(liquidity) : rows;
  const coins = start === undefined ? assembled : withPaidSpots(assembled, start, paidUntil);
  const recentBuys = context.includeRecentBuys ? recentPageBuys(sides, coins, context.includeRecentBuyUsd === true) : [];
  return { coins, page: pageNumber, pages, total, ...(query.ranked ? { ranked } : {}), next_cursor: nextCursor, window: query.window, clock_ms: bounds.clockMs, as_of: asOf,
    ...(recentBuys.length > 0 && { recent_buys: recentBuys }) };
}

/**
 * `presale` values, repeatable: each a presale id or a standalone coin's
 * type, at most `HOME_COINS_MAX_IDS` distinct; else `invalid_parameter`
 * (`presale`).
 */
export function parsePresaleIds(params: URLSearchParams): readonly string[] {
  const ids = [...new Set(params.getAll("presale"))];
  return socialParameter(z.array(z.union([z.string().regex(SUI_OBJECT_ID_PATTERN), z.string().regex(COIN_TYPE)])).min(1).max(HOME_COINS_MAX_IDS), ids, "presale");
}

/** `window` for `/home/coins`: absent is `HOME_DEFAULT_WINDOW`; once, one of `HOME_V1_WINDOWS`; else `invalid_parameter`. */
export function parseHomeCoinsWindow(params: URLSearchParams): HomeV1Window {
  const windows = params.getAll("window");
  const window = windows[0] ?? HOME_DEFAULT_WINDOW;
  if (windows.length > 1 || !isHomeV1Window(window)) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "window" } });
  return window;
}

/** The items of these sales and standalone coins in the order asked (any lifecycle), with their market volumes. */
export async function readHomeCoinsByIds(
  db: ReadableDatabase,
  presaleIds: readonly string[],
  window: HomeV1Window,
  context: HomeReadContext,
): Promise<HomeCoinsByIds> {
  const step = readSteps("home_coins", { window });
  const [bounds, asOf] = await step("bounds", () => readBoundsAndAsOf(db, context.nowMs));
  const span = homeSpan(window, bounds);
  const kinds = visibleKinds(context.hiddenKinds);
  const scope = idsScope(presaleIds, true);
  const actors: ActorScope = { kind: "everyone" };
  const [facts, sides] = await Promise.all([
    // A saved coin with no market here (SUI) has its price and nothing else: only the facts know it, so no activity is read for it.
    step("facts", () => readCoinFacts(db, { ...scope, priceOnly: true }, span, context)),
    step("sides", () => readSides(db, { span, bounds, kinds, sales: scope, actors })),
  ]);
  const counts = countsOf(sides);
  const found = presaleIds.flatMap((id) => {
    const row = facts.get(id);
    return row ? [candidateOf(row, counts.get(id), span)] : [];
  });
  const tradesVisible = kinds.includes("trade_buy") && kinds.includes("trade_sell");
  const highCoin = context.includeRecordedHigh && tradesVisible && found.length === 1 ? found[0]?.facts : undefined;
  const [rows, liquidity, high] = await Promise.all([
    step("assemble", () => assembleCoins(db, { read: "home_coins", candidates: found, sides, span, bounds, kinds, actors, scope: "pool", context })),
    context.includePoolLiquidity ? readCoinLiquidity(db, found.map((item) => item.facts), bounds, context) : undefined,
    highCoin && !highCoin.tracked_pool_only ? readRecordedHigh(db, highCoin.coin_type, bounds) : undefined,
  ]);
  const coins = rows.map((row) => {
    const coin = liquidity ? liquidity(row) : row;
    return high && coin.coin_type === highCoin?.coin_type ? { ...coin, recorded_high: high } : coin;
  });
  const poolVolumes = Object.fromEntries(coins.map((coin) => {
    const sourceId = coin.presale_id ?? coin.coin_type;
    if (!tradesVisible || facts.get(sourceId)?.tracked_pool_only) return [coin.coin_type, null];
    const amounts = totalsOf(sides.filter((side) => side.sale === sourceId && (side.kind === "trade_buy" || side.kind === "trade_sell")));
    return [coin.coin_type, amounts.length > 0 ? amounts : [{
      quote_type: coin.quote.type, quote_symbol: coin.quote.symbol, quote_decimals: coin.quote.decimals,
      atoms: "0", usd: null, usd_complete: false,
    }]];
  }));
  return { coins, missing: presaleIds.filter((id) => !facts.has(id)), window, clock_ms: bounds.clockMs, as_of: asOf, pool_volumes: poolVolumes };
}

export type { Candidate };
export { candidateOf };

/** A larger holder preview is bounded to one coin so one request never fans out to 5,000 rows. */
export function parseHolderLimit(params: URLSearchParams, coinCount: number): number {
  const values = params.getAll("holder_limit");
  if (values.length === 0) return HOME_TOP_HOLDERS;
  const [limit] = socialParameter(z.tuple([
    z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).pipe(z.number().min(1).max(HOME_MAX_HOLDERS))
      .refine((value) => value <= HOME_TOP_HOLDERS || coinCount === 1),
  ]), values, "holder_limit");
  return limit;
}
