import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { Params } from "@blast/core/modules/social/presales/sql.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { identitySql, namedWalletsOfSql, namedWalletsSql } from "@blast/core/modules/social/read-model/naming.ts";
import { tinyTradeSql, tradeUnderUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import { UNSOLD_LEFTOVER } from "@blast/server/modules/social/portfolio/trade-evidence.ts";
import { HOME_DISCOVER_COIN_SOURCES, HOME_EXACT_COIN_SOURCES, HOME_FILLING_CURVE_SOURCES, HOME_LIST_COIN_SOURCES, homeClosestCurveSources, homeNewCoinSources, homeTrendingCoinSources, priceOnlyCoinSource } from "@blast/server/modules/social/home/sources.ts";

import { HOME_KINDS, HOME_WINDOW_MS, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";

/**
 * The SQL every Home read is built from. One shape, three scopes:
 *
 * 1. `home_bounds`: the watermark's committed checkpoints and times, which bound
 *    every scan (trades by the market pipeline's checkpoint, presale kinds by
 *    the presale pipeline's) and set the chain clock the windows end at.
 * 2. `win`: the window's activity rows, a range of blast-infra's
 *    `(timestamp_ms DESC)` index, kept to the kinds asked for, without what a
 *    swap's route kept or sent on (`UNSOLD_LEFTOVER`): it is no trade.
 * 3. `rows`: those rows attributed to a sale (`sale`): a row with a
 *    `presale_id` by it, a trade without one by its coin, through the shown coin sources so a hidden sale’s rows never count
 *    (T-043). Discover also includes standalone vault coin identities.
 * 4. `named` and `who`: the naming rule as a set
 *    (`read-model/naming.ts`), materialized once for the window's distinct
 *    wallets, so each row is one identity: the account that names it at the
 *    row's time, else its wallet.
 *
 * A scope narrows `rows` to one sale, to a set of sales, or to the wallets of
 * the accounts one viewer follows (the Following source, where the naming
 * rule still decides what is shown). Every statement names only
 * `chain_read_v1` views and the social tables, which
 * `assertChainReadThroughViews` guards.
 */

type BoundsRow = {
  market_checkpoint: string | null;
  market_timestamp_ms: string | null;
  presale_checkpoint: string | null;
  presale_timestamp_ms: string | null;
  has_dex_volume: boolean;
  has_tracked_dex_volume: boolean;
  has_coin_dex_volume: boolean;
  has_dex_trade_sides: boolean;
  has_pool_sides: boolean;
  has_wallet_services: boolean;
};

/** Whether this reader may read blast-infra's wallet services list yet (`HomeBounds.hasWalletServices`). */
export const HAS_WALLET_SERVICES_SQL = "coalesce(has_table_privilege(to_regclass('chain_read_v1.wallet_services'), 'SELECT'), false)";

const BOUNDS_SQL = `SELECT market_checkpoint, market_timestamp_ms, presale_checkpoint, presale_timestamp_ms,
  to_regclass('chain_read_v1.dex_swap_volume') IS NOT NULL
    AND to_regclass('chain_read_v1.dex_swap_volume_coverage') IS NOT NULL AS has_dex_volume,
  to_regclass('chain_read_v1.dex_swap_volume_tracked_coverage') IS NOT NULL AS has_tracked_dex_volume,
  to_regclass('chain_read_v1.dex_swap_volume_coin_coverage') IS NOT NULL AS has_coin_dex_volume,
  EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = to_regclass('chain_read_v1.dex_swap_volume')
      AND attname = 'trade_side' AND attnum > 0 AND NOT attisdropped) AS has_dex_trade_sides,
  coalesce(has_table_privilege(to_regclass('chain_read_v1.pool_activity_sides'), 'SELECT'), false) AS has_pool_sides,
  ${HAS_WALLET_SERVICES_SQL} AS has_wallet_services
FROM chain_read_v1.watermark`;
assertChainReadThroughViews(BOUNDS_SQL);

export type HomeBounds = Readonly<{
  presaleCheckpoint: number;
  marketCheckpoint: number;
  /** The chain clock the windows end at: the later committed pipeline time, never past the server's clock. */
  clockMs: number;
  /** The market pipeline's time, never past the server's clock: trades are read up to it. */
  marketClockMs?: number;
  presaleClockMs?: number;
  /** DEX volume ends at the market pipeline's time once its projection exists on the replica. */
  dexClockMs?: number;
  hasTrackedDexVolume?: boolean;
  hasCoinDexVolume?: boolean;
  /** The swap view carries each swap's direction (`trade_side`), so a count can carry its buy/sell split. */
  hasDexTradeSides?: boolean;
  /**
   * This reader may read blast-infra's per-pool minute sides (`chain_read_v1.pool_activity_sides`), so a trading
   * coin's net comes from them. A rollback of that view (blast-infra docs/deploy.md) turns it off.
   */
  hasPoolSides?: boolean;
  /**
   * This reader may read blast-infra's wallet services list (`chain_read_v1.wallet_services`: Blast's own wallets,
   * burn addresses, routers, exchanges), so the Top 10 figure leaves those wallets out (`holderBalanceSql`) and
   * holder lists tag them.
   * Until blast-infra publishes the view, or after it revokes the reader's SELECT, they count as before.
   */
  hasWalletServices?: boolean;
}>;

/** The watermark's bounds, or `service_unavailable` when a pipeline has committed nothing readable. */
export async function readHomeBounds(db: ReadableDatabase, nowMs: number): Promise<HomeBounds> {
  const row = (await db.read<BoundsRow>(BOUNDS_SQL)).rows[0];
  if (!row || row.presale_checkpoint === null || row.presale_timestamp_ms === null || row.market_checkpoint === null) {
    throw new SocialRouteError("service_unavailable");
  }
  const presaleMs = Number(row.presale_timestamp_ms);
  const marketMs = row.market_timestamp_ms === null ? presaleMs : Number(row.market_timestamp_ms);
  return {
    presaleCheckpoint: Number(row.presale_checkpoint),
    marketCheckpoint: Number(row.market_checkpoint),
    clockMs: Math.min(nowMs, Math.max(presaleMs, marketMs)),
    marketClockMs: Math.min(nowMs, marketMs),
    presaleClockMs: Math.min(nowMs, presaleMs),
    ...(row.has_pool_sides && row.market_timestamp_ms !== null && { hasPoolSides: true }),
    ...(row.has_wallet_services && { hasWalletServices: true }),
    ...(row.has_dex_volume && row.market_timestamp_ms !== null ? {
      dexClockMs: Math.min(nowMs, marketMs),
      hasTrackedDexVolume: row.has_tracked_dex_volume,
      hasCoinDexVolume: row.has_coin_dex_volume,
      hasDexTradeSides: row.has_dex_trade_sides,
    } : {}),
  };
}

/** The window a read scans: `(fromMs, toMs]`. */
export type HomeSpan = Readonly<{ window: HomeTrendingWindow; fromMs: number; toMs: number }>;

export function homeSpan(window: HomeTrendingWindow, bounds: HomeBounds): HomeSpan {
  return { window, fromMs: bounds.clockMs - HOME_WINDOW_MS[window], toMs: bounds.clockMs };
}

/**
 * Which markets a read attributes: public Discover (`almost`: only its
 * Graduating curves, `homeClosestCurveSources`, the ones traded
 * in its span first; `progress`: the app Home's Graduating curves; `filling`: every curve still filling, for a filtered app Home; `launched`: only the coins launched after `fromMs`,
 * `homeNewCoinSources`), all shown sales, or
 * specific markets. `includeStandalone` widens `all` and `ids` from shown
 * presales to every listed coin (`HOME_LIST_COIN_SOURCES`: presales, launch
 * vault coins, live curves and tracked pools), keyed by presale id or coin
 * type. Discover's `presales` (Trending with `presales=1`) adds
 * the presales not trading yet, bounded at the chain clock (`presaleScopeSql`),
 * and its `curves` the live curves traded in the window (`tradedCurveSql`).
 */
type SelectedSale = Readonly<{
  source_id: string;
  presale_id: string | null;
  sale_token: string;
  quote_type: string;
  quote_symbol: string;
  quote_decimals: number;
  sale_decimals: number;
  sale_symbol: string;
  sale_name: string;
  sale_icon_url: string | null;
  lifecycle: string;
}>;

export type SaleScope =
  | Readonly<{ kind: "discover"; almost?: TradedCurves; progress?: CurveProgress; filling?: true; launched?: Readonly<{ fromMs: number }>; presales?: Readonly<{ clockMs: number; fromMs: number }>; curves?: TradedCurves }>
  | Readonly<{ kind: "selected"; coins: readonly SelectedSale[]; restrictActivity: boolean }>
  | Readonly<{ kind: "all"; includeStandalone?: boolean }>
  | Readonly<{ kind: "ids"; presaleIds: readonly string[]; includeStandalone?: boolean; exact?: boolean; priceOnly?: boolean }>;

/** The app Home's Graduating curves (`homeClosestCurveSources` with `progress`): at `minBps` or more, fullest first, at most `limit`. */
export type CurveProgress = Readonly<{ minBps: number; limit: number }>;

/** Specific markets keyed by presale id or coin type (a key with `::`); any coin type widens the source to every listed coin. */
export const idsScope = (keys: readonly string[], exact = false): Extract<SaleScope, { kind: "ids" }> => ({ kind: "ids", exact: exact && keys.length === 1, presaleIds: keys, includeStandalone: keys.some((key) => key.includes("::")) });

/** Whose rows a read keeps: everyone, or the wallets the naming rule names for a set of accounts (a viewer's follows). */
export type ActorScope =
  | Readonly<{ kind: "everyone" }>
  | Readonly<{ kind: "followed"; viewerAccountId: string }>;

export type RowsRequest = Readonly<{
  span: HomeSpan;
  bounds: HomeBounds;
  kinds: readonly string[];
  sales: SaleScope;
  actors: ActorScope;
  /** Drop trades proven under this many dollars; other kinds and unpriced trades stay. */
  minTradeUsd?: number;
  /**
   * Keep tiny trades (`TINY_TRADE_USD`), flagged `tiny`, for a read that sums
   * volume (`readSides`); every other read drops them.
   */
  keepTiny?: boolean;
}>;

/** How far ahead a scheduled sale joins Trending: far enough not to miss one, near enough to bound spam. */
export const HOME_UPCOMING_SALE_MS = 30 * 86_400_000;

/** Savers per sale (migration 0168): counts only, accounts with a verified X link. */
export const PRESALE_SAVERS = "social_presale_savers";

/**
 * The presales not trading yet that Trending lists (never cancelled; the
 * caller keeps test-SUI quotes out): a scheduled sale opening within
 * `HOME_UPCOMING_SALE_MS`; a Pending (unscheduled) one only once someone
 * saved it, since creating a sale is free; a live one; and one that ended or
 * was funded inside the window, whose last commits are still traction.
 */
function presaleScopeSql(alias: string, presales: Readonly<{ clockMs: number; fromMs: number }>, params: Params): string {
  const now = `${params.add(presales.clockMs)}::bigint`;
  const from = `${params.add(presales.fromMs)}::bigint`;
  return `(${alias}.presale_id IS NOT NULL AND (
        (${alias}.lifecycle = 'open' AND ${alias}.start_ms > ${now} AND ${alias}.start_ms <= ${now} + ${HOME_UPCOMING_SALE_MS})
        OR (${alias}.lifecycle = 'pending' AND EXISTS (SELECT 1 FROM ${PRESALE_SAVERS} sv WHERE sv.presale_id = ${alias}.presale_id))
        OR (${alias}.lifecycle IN ('open', 'funded') AND ${alias}.start_ms <= ${now} AND ${alias}.end_ms > ${from})))`;
}

/**
 * The span a live curve counts as traded in: a buy or sell of the curve's
 * coin inside `(fromMs, toMs]`, committed by `marketCheckpoint`, of a visible
 * trade kind, as the window's own rows count it (`rowsWithSql`). Trending
 * lists the curves traded in its window; Graduating ranks the
 * ones traded in the last 24 hours first.
 */
export type TradedCurves = Readonly<{ fromMs: number; toMs: number; marketCheckpoint: number; kinds: readonly string[] }>;

/** A live curve (`lp`) with a trade in the window: a range of blast-infra's `(coin_type, timestamp_ms DESC)` index. */
function tradedCurveSql(curves: TradedCurves, params: Params): string {
  return `EXISTS (SELECT 1 FROM chain_read_v1.activity a
        WHERE a.coin_type = lp.coin_type AND a.timestamp_ms > ${params.add(curves.fromMs)}::bigint AND a.timestamp_ms <= ${params.add(curves.toMs)}::bigint
          AND a.kind = ANY(${params.add([...curves.kinds])}::text[]) AND a.checkpoint <= ${params.add(curves.marketCheckpoint)}::bigint
          AND NOT ${tinyTradeSql("a")})`;
}

function discoverSourcesSql(scope: Extract<SaleScope, { kind: "discover" }>, params: Params): string {
  if (scope.progress) return homeClosestCurveSources("FALSE", `${params.add(CREATE_TEST_SUI_QUOTE_TYPE)}::text`, scope.progress);
  if (scope.almost) return homeClosestCurveSources(tradedCurveSql(scope.almost, params), `${params.add(CREATE_TEST_SUI_QUOTE_TYPE)}::text`);
  if (scope.filling) return HOME_FILLING_CURVE_SOURCES;
  if (scope.launched) return homeNewCoinSources(`${params.add(scope.launched.fromMs)}::bigint`);
  return scope.curves ? homeTrendingCoinSources(tradedCurveSql(scope.curves, params)) : HOME_DISCOVER_COIN_SOURCES;
}

export function scopedHomeCoinsSql(scope: SaleScope, params: Params): string {
  if (scope.kind === "discover") {
    const listed = scope.presales ? `(p.lifecycle = 'migrated' OR ${presaleScopeSql("p", scope.presales, params)})` : "p.lifecycle = 'migrated'";
    return `(SELECT p.* FROM ${discoverSourcesSql(scope, params)} p
      WHERE ${listed} AND p.quote_type IS DISTINCT FROM ${params.add(CREATE_TEST_SUI_QUOTE_TYPE)}::text)`;
  }
  if (scope.kind === "selected") {
    // Activity uses the same sources and quote metadata as the cached facts.
    return `(SELECT selected.* FROM jsonb_to_recordset(${params.add(JSON.stringify(scope.coins))}::jsonb) AS selected(
      source_id text, presale_id text, sale_token text, quote_type text, quote_symbol text,
      quote_decimals int, sale_decimals int, sale_symbol text, sale_name text, sale_icon_url text, lifecycle text))`;
  }
  const sales = `(SELECT p.presale_id AS source_id,p.*,FALSE AS tracked_pool_only FROM ${SHOWN_PRESALES} p)`;
  if (scope.kind === "all") return scope.includeStandalone ? HOME_LIST_COIN_SOURCES : sales;
  const standalone = scope.exact ? HOME_EXACT_COIN_SOURCES : HOME_LIST_COIN_SOURCES;
  const source = scope.includeStandalone ? standalone : sales;
  const priceOnly = scope.priceOnly ? priceOnlyCoinSource(scope.presaleIds) : null;
  return `(SELECT p.* FROM ${source} p WHERE p.source_id = ANY(${params.add([...new Set(scope.presaleIds)])}::text[])${priceOnly ? `
    UNION ALL ${priceOnly}` : ""})`;
}

/**
 * The `WITH` prefix every statement starts from: `home_sales`, `home_window`,
 * `home_rows`, `home_named`, `home_who` (prefixed: the chain-view guard
 * refuses a relation named like a blast-infra table, `coins` or `trades`).
 * Columns of `home_who`: the activity row's, plus `sale` (the
 * presale id or standalone coin type), `account_id` (null when unnamed) and `who` (`a:<account id>`
 * or `w:<wallet>`), with the sale's quote and decimals beside it.
 */
export function rowsWithSql(request: RowsRequest, params: Params): string {
  const { span, bounds, kinds, sales, actors, minTradeUsd, keepTiny } = request;
  const from = params.add(span.fromMs);
  const to = params.add(span.toMs);
  const kindList = params.add([...kinds]);
  const presaleCp = params.add(bounds.presaleCheckpoint);
  const marketCp = params.add(bounds.marketCheckpoint);
  const followed = actors.kind === "followed"
    ? `home_followed AS (SELECT f.target_id::uuid AS account_id FROM social_follows f
      WHERE f.follower_account_id = ${params.add(actors.viewerAccountId)}::uuid AND f.target_kind = 'account'),
    home_named AS MATERIALIZED (${namedWalletsSql("named_account.account_id IN (SELECT fw.account_id FROM home_followed fw)")}),`
    : "";
  const winJoin = actors.kind === "followed"
    ? `JOIN home_named nw ON nw.address = a.actor AND nw.named_from_ms <= a.timestamp_ms`
    : "";
  const namedAfter = actors.kind === "everyone"
    ? `home_named AS MATERIALIZED (${namedWalletsOfSql("ARRAY(SELECT DISTINCT r.actor FROM home_rows r)")}),`
    : "";
  const source = scopedHomeCoinsSql(sales, params);
  // A few coins: their own rows through the coin and sale indexes, not the whole window
  // (Graduating: at most `HOME_CLOSEST_CURVES` curves, all without a sale).
  const fewCoins = (sales.kind === "discover" && (sales.almost || sales.progress || sales.filling))
    ? "AND a.coin_type IN (SELECT hs.coin_type FROM home_sales hs)"
    : ((sales.kind === "discover" && sales.launched) || (sales.kind === "selected" && sales.restrictActivity))
      ? `AND (a.coin_type IN (SELECT hs.coin_type FROM home_sales hs)
          OR a.presale_id IN (SELECT hs.presale_id FROM home_sales hs WHERE hs.presale_id IS NOT NULL))`
      : "";
  const tradeFloor = minTradeUsd === undefined ? "" : minTradeSql(minTradeUsd, params);
  const tinyFloor = keepTiny ? "" : `AND NOT ${tinyTradeSql("a")}`;
  return `WITH home_sales AS (
    SELECT p.source_id, p.presale_id, p.sale_token AS coin_type, p.quote_type, p.quote_symbol, p.quote_decimals, p.sale_decimals,
      p.sale_symbol, p.sale_name, p.sale_icon_url, p.lifecycle
    FROM ${source} p
  ),
  ${followed}
  home_window AS (
    SELECT a.activity_id, a.checkpoint, a.tx_slot, a.event_slot, a.part, a.kind, a.timestamp_ms, a.digest, a.actor,
      a.presale_id, a.coin_type, a.quote_type, a.quote_amount, a.coin_amount, a.quote_refund, a.usd_value, a.market_cap_usd, a.venue,
      ${tinyTradeSql("a")} AS tiny
    FROM chain_read_v1.activity a
    ${winJoin}
    WHERE a.timestamp_ms > ${from}::bigint AND a.timestamp_ms <= ${to}::bigint
      AND a.kind = ANY(${kindList}::text[])
      AND a.checkpoint <= CASE WHEN a.kind IN ('presale_commit', 'presale_claim') THEN ${presaleCp}::bigint ELSE ${marketCp}::bigint END
      ${fewCoins}
      AND NOT ${UNSOLD_LEFTOVER}
      ${tradeFloor}
      ${tinyFloor}
  ),
  home_rows AS (
    SELECT c.source_id AS sale, c.coin_type AS sale_coin, c.quote_type AS sale_quote, c.quote_symbol AS sale_quote_symbol,
      c.quote_decimals AS sale_quote_decimals, c.sale_decimals, w.*
    FROM home_window w JOIN home_sales c ON c.presale_id = w.presale_id
    UNION ALL
    SELECT c.source_id, c.coin_type, c.quote_type, c.quote_symbol, c.quote_decimals, c.sale_decimals, w.*
    FROM home_window w JOIN home_sales c ON c.coin_type = w.coin_type WHERE w.presale_id IS NULL
  ),
  ${namedAfter}
  home_who AS (
    SELECT r.*, n.account_id,
      ${identitySql("n.account_id", "r.actor")} AS who
    FROM home_rows r
    LEFT JOIN home_named n ON n.address = r.actor AND n.named_from_ms <= r.timestamp_ms
  )`;
}

/**
 * Keeps a trade unless it is proven under `minUsd`, as the web's dust rule
 * judges it (`small-trades.ts`): USDC at par by its atoms, any other quote by
 * its USD, and a trade without that amount never counts as dust.
 */
function minTradeSql(minUsd: number, params: Params): string {
  return `AND NOT ${tradeUnderUsdSql("a", `${params.add(String(minUsd))}::numeric`)}`;
}

/**
 * A statement over the prefix as the read-only database accepts it: it
 * admits `SELECT` statements only, so the `WITH` chain is wrapped as a
 * derived table (as the feed's backers read is).
 */
export function selectHome(withPrefix: string, body: string): string {
  return `SELECT home_result.* FROM (${withPrefix}
  ${body}) AS home_result`;
}

/** The keyset order of activity rows, newest first. */
export const ROW_ORDER = (alias: string) =>
  `${alias}.timestamp_ms DESC, ${alias}.checkpoint DESC, ${alias}.tx_slot DESC, ${alias}.event_slot DESC, ${alias}.part DESC`;

/** One (sale, who, kind, quote asset) sum, as `sidesSql` yields it. */
export type SideRow = Readonly<{
  sale: string;
  who: string;
  kind: string;
  quote_type: string;
  sale_quote: string;
  sale_quote_symbol: string;
  sale_quote_decimals: number;
  n: string;
  /** The trades on the coin's Blast curve, tiny ones too, as the live tape counts. Absent on rows an older server cached. */
  curve_n?: string;
  atoms: string;
  usd: string | null;
  unpriced: string;
  tokens: string | null;
  latest_ms: string;
  recent_buy?: readonly [string, string, string, string, string, string, string | null] | null;
}>;

/**
 * Per (sale, who, kind, quote asset): count, exact atoms, priced USD, unpriced rows, tokens and the latest time.
 * Over `keepTiny` rows the count `n` and the time skip tiny trades; `curve_n` and the sums keep them (volume counts them).
 */
export const sidesSelect = (extraColumns = "") => `SELECT w.sale, w.who, w.kind, w.quote_type, w.sale_quote, w.sale_quote_symbol, w.sale_quote_decimals,
      count(*) FILTER (WHERE NOT w.tiny)::text AS n, count(*) FILTER (WHERE w.venue = 'blast_curve')::text AS curve_n, coalesce(sum(w.quote_amount), 0)::text AS atoms, sum(w.usd_value)::text AS usd,
      count(*) FILTER (WHERE w.usd_value IS NULL)::text AS unpriced,
      sum(w.coin_amount)::text AS tokens,
      coalesce(max(w.timestamp_ms) FILTER (WHERE NOT w.tiny), max(w.timestamp_ms))::text AS latest_ms${extraColumns}
    FROM home_who w`;

/** The grouping of the sides read. */
export const SIDES_GROUP = `GROUP BY w.sale, w.who, w.kind, w.quote_type, w.sale_quote, w.sale_quote_symbol, w.sale_quote_decimals`;

/** One grouped participant, as `groupedSql` yields it. */
export type GroupedRow = Readonly<{
  sale: string;
  who: string;
  account_id: string | null;
  wallet: string;
  events_total: string;
  latest_ms: string;
  latest_kind: string;
}>;

/** Per (sale, who): the wallet, the event count, the latest time and the kind of the latest row. */
export const GROUPED_SELECT = `SELECT w.sale, w.who, w.account_id, min(w.actor) AS wallet, count(*)::text AS events_total,
      max(w.timestamp_ms)::text AS latest_ms,
      (array_agg(w.kind ORDER BY ${ROW_ORDER("w")}))[1] AS latest_kind
    FROM home_who w`;

/** The `GROUP BY` of `GROUPED_SELECT`. */
export const GROUPED_GROUP = `GROUP BY w.sale, w.who, w.account_id`;

const WHY_KEY = (n: number) => `CASE WHEN w.entry_id ~ '^a:[0-9]{1,18}:[0-9]{1,10}:[0-9]{1,10}:[0-9]{1,10}$' THEN split_part(w.entry_id, ':', ${n}) END`;

/**
 * Every active why with the sale it is about: the why's own `presale_id`
 * (the trigger copies the activity row's), or, for a why on a trade whose
 * row carries no sale (before T-038 stamped them), the shown sale whose coin
 * the trade's row names (one key lookup of the activity row, only for those
 * whys). Columns: `why_id`, `author_account_id`, `created_at`, `entry_id`,
 * `sale`. Filter with `${WHY_SALE_FILTER}` conditions on `w` before the
 * outer `sale` condition, so the index on `(presale_id, entry_id)` serves the
 * stamped whys.
 */
export function whySalesSql(whereOnWhys: string): string {
  return `SELECT w.why_id, w.author_account_id, w.created_at, w.entry_id, coalesce(w.presale_id, s.presale_id) AS sale
    FROM social_whys w
    LEFT JOIN LATERAL (
      SELECT a.coin_type FROM chain_read_v1.activity a
      WHERE w.presale_id IS NULL
        AND a.checkpoint = (${WHY_KEY(2)})::bigint AND a.tx_slot = (${WHY_KEY(3)})::bigint
        AND a.event_slot = (${WHY_KEY(4)})::bigint AND a.part = (${WHY_KEY(5)})::bigint
    ) a ON TRUE
    LEFT JOIN ${SHOWN_PRESALES} s ON w.presale_id IS NULL AND s.sale_token = a.coin_type
    WHERE w.state = 'active' AND ${whereOnWhys}`;
}

/** The kinds a read scans by default: all four. */
export const ALL_KINDS: readonly string[] = HOME_KINDS;

/** The kinds left after hiding some (the trade kinds while trading is hidden, OA-7). */
export function visibleKinds(hiddenKinds: readonly string[]): readonly string[] {
  const hidden = new Set(hiddenKinds);
  return ALL_KINDS.filter((kind) => !hidden.has(kind));
}

export { Params };
