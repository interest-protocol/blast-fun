import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsProjectUrl, poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import {
  APP_HOME_BONDING_MIN_BPS,
  APP_HOME_COLUMN_ROWS,
  APP_HOME_DEFAULT_WINDOW,
  APP_HOME_COLUMNS,
  APP_HOME_PROGRESS_CUT_BPS,
  type AppHome,
  type AppHomeColumn,
  type AppHomeCoin,
  type AppHomeLinks,
  httpsUrlSchema,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { appHomeFilterParams, parseAppHomeFilters, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { HOME_DEFAULT_QUERY, HOME_DEX_SIDES_PARAM, HOME_DEX_SWAPS_PARAM, isHomeWindow, type HomeCoin, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { normalizeSaleLink, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";
import { tinyTradeSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { readStep } from "@blast/server/modules/social/read-steps.ts";
import { optionalSource } from "@blast/server/modules/social/optional-source.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import {
  assembleCoins,
  livePoolKey,
  tradedPoolKeys,
  curveOf,
  isGraduated,
  isKnownDeployer,
  selectHomeDiscoverPage,
  type Candidate,
  type HomeDiscoverBase,
  type HomeReadContext,
} from "./coins.ts";
import { heatOf, isHot, readAppHomeHeat, type HeatCounts } from "./heat.ts";
import { pageOf } from "./rank.ts";
import { visibleKinds } from "./sql.ts";
import { readAppHomeCreators, readAppHomeMadeFor } from "./creator-facts.ts";
import { readProTraders } from "./pro-traders.ts";
import { readAppHomeMetrics } from "./app-home-metrics.ts";
import { pastLineOf, readPastLines } from "./past-lines.ts";
import { readFilteredHomeColumns } from "./app-home-filtered.ts";

export type AppHomeOptions = Readonly<{ liveMetrics?: boolean; filters?: AppHomeFilters }>;

/** Count and side projections share a build. History and the lane filters change the build itself; `filters` is absent when none is on. */
export function parseAppHomeRequest(params: URLSearchParams): AppHomeOptions & { window: HomeWindow } {
  const flags: readonly string[] = [HOME_DEX_SWAPS_PARAM, HOME_DEX_SIDES_PARAM, "live_metrics"];
  const filters = laneFiltersOf(params);
  const filterParams = appHomeFilterParams(filters);
  const unknown = [...params.keys()].find((name) => name !== "window" && !filterParams.has(name) && !flags.includes(name));
  if (unknown !== undefined) throw new SocialRouteError("invalid_parameter", { extra: { parameter: unknown } });
  for (const parameter of flags) {
    const values = params.getAll(parameter);
    if (values.length > 1 || (values.length === 1 && values[0] !== "1")) {
      throw new SocialRouteError("invalid_parameter", { extra: { parameter } });
    }
  }
  if (params.has(HOME_DEX_SIDES_PARAM) && !params.has(HOME_DEX_SWAPS_PARAM)) {
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: HOME_DEX_SIDES_PARAM } });
  }
  const windows = params.getAll("window");
  const window = windows[0] ?? APP_HOME_DEFAULT_WINDOW;
  if (windows.length > 1 || !isHomeWindow(window) || (filterParams.size > 0 && window !== "24h")) {
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: "window" } });
  }
  return { window, liveMetrics: params.has("live_metrics"), ...(filterParams.size > 0 && { filters }) };
}

function laneFiltersOf(params: URLSearchParams): AppHomeFilters {
  try {
    return parseAppHomeFilters(params);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: error.message } });
  }
}

/**
 * The base each column reads: Discover's New (the newest `HOME_NEW_LIMIT`
 * launches of the last `HOME_NEW_SPAN_MS`), the app Home's own Graduating
 * base (`APP_GRADUATING_BASE`), and Discover's whole list. A filtered board
 * reads New and Graduating from one base of every filling curve (`FILLING_CURVES_BASE`).
 */
export type AppHomeBases = Readonly<{ new: HomeDiscoverBase; graduating: HomeDiscoverBase; all: HomeDiscoverBase; sales?: HomeDiscoverBase }>;
type ColumnBase = Pick<HomeDiscoverBase, "candidates" | "bounds">;

/**
 * A presale raising now, as a lane row (Jose, 2026-12-17: a presale is a
 * normal row that moves New → Graduating → Graduated like a curve): open and
 * started, or funded and waiting for the keeper to launch its pool. Its
 * progress is its fill (raised over target, capped at 10,000), its age its
 * opening. Upcoming, pending and cancelled sales are not on the lanes; a
 * migrated one is a coin in Graduated.
 */
export function liveSaleRows(base: ColumnBase | undefined): readonly Candidate[] {
  if (!base) return [];
  const clock = base.bounds.clockMs;
  return base.candidates.flatMap((candidate) => {
    const { facts } = candidate;
    if (facts.presale_id === null) return [];
    const start = Number(facts.start_ms);
    const live = (facts.lifecycle === "open" && start <= clock) || facts.lifecycle === "funded";
    if (!live) return [];
    const target = BigInt(facts.raise_target);
    if (target === 0n) return [];
    const fill = BigInt(facts.raised) * 10_000n / target;
    return [{ ...candidate, progressBps: Number(fill > 10_000n ? 10_000n : fill), launchedMs: start }];
  });
}

/**
 * The three columns' coins from their bases (rules in `contracts/app-home.ts`):
 * New and Graduating split the live curves at `APP_HOME_PROGRESS_CUT_BPS`;
 * Graduated is Discover's Graduated stage by Trending. A curve whose target is
 * unknown has no progress and is in neither. The bases are cached apart, so a
 * coin can cross the line between two of them: it stays only in its furthest
 * column (Graduated, then Graduating, then New), and the nearer column fills
 * from the coins after it.
 */
export function appHomeColumns(
  bases: Readonly<{ new: ColumnBase; graduating: ColumnBase; all: ColumnBase; sales?: ColumnBase }>,
  window: HomeWindow,
): Readonly<Record<AppHomeColumn, readonly Candidate[]>> {
  // The curve bases are cached apart from the whole list, so for a moment a graduated coin can still read as a
  // filling curve; it is never a curve to fill, wherever Graduated ranks it and whatever key its row carries.
  const moved = new Set(bases.all.candidates.filter(({ facts }) => isGraduated(facts)).map(({ facts }) => facts.coin_type));
  const filling = (candidate: Candidate) => !moved.has(candidate.facts.coin_type);
  const sales = liveSaleRows(bases.sales);
  const freshSales = sales.filter((candidate) => candidate.progressBps! < APP_HOME_PROGRESS_CUT_BPS);
  const fresh = [...bases.new.candidates.filter((candidate) =>
    candidate.facts.curve_lifecycle === "live" && candidate.progressBps != null && candidate.progressBps < APP_HOME_PROGRESS_CUT_BPS
      && filling(candidate)), ...freshSales];
  // The base already holds only these, fullest first; the test keeps the column right whatever the base holds.
  const graduating = [...bases.graduating.candidates
    .filter((candidate) => candidate.progressBps != null && candidate.progressBps >= APP_HOME_PROGRESS_CUT_BPS && filling(candidate)),
  ...sales.filter((candidate) => candidate.progressBps! >= APP_HOME_PROGRESS_CUT_BPS)];
  const graduated = selectHomeDiscoverPage(bases.all, {
    ...HOME_DEFAULT_QUERY, window, stage: "graduated", sort: "relevant", limit: APP_HOME_COLUMN_ROWS, page: 1,
  }, null).page;
  const shown = new Set(graduated.map(keyOf));
  const graduatingPage = pageOf(graduating.filter((candidate) => !shown.has(keyOf(candidate))), "progress", null, APP_HOME_COLUMN_ROWS).page;
  // Every coin past the cut leaves New, also one ranked below Graduating's 20 rows.
  for (const candidate of graduating) shown.add(keyOf(candidate));
  return {
    new: pageOf(fresh.filter((candidate) => !shown.has(keyOf(candidate))), "newest", null, APP_HOME_COLUMN_ROWS).page,
    graduating: graduatingPage,
    graduated,
  };
}

const keyOf = (candidate: Candidate) => candidate.facts.presale_id ?? candidate.facts.coin_type;

const NO_LINKS: AppHomeLinks = Object.freeze({ x: null, telegram: null, website: null });
/** No coin's heat: what the page falls back to when the heat read is unavailable. */
const NO_HEAT_READ: ReadonlyMap<string, HeatCounts> = new Map();

type LinkFields = {
  site: string | null;
  x_handle: string | null;
  telegram: string | null;
};
type ReplicaDetailsRow = LinkFields & {
  coin_type: string;
  launch_id: string | null;
  description: string | null;
  last_trade_ms: string | null;
};
type DraftRow = LinkFields & { launch_id: string };

/**
 * Where a published launch's own links are read. `primary` (the default, the
 * live route): the drafts table, which only `blast_web` may read. `replica_view`:
 * the same four fields of published drafts through `social_launch_draft_links`
 * (0180), the one view over the table that `blast_replica` may read.
 */
export type DraftLinksSource = "primary" | "replica_view";
export type AppHomeDatabases = Readonly<{ replica: ReadableDatabase; primary: ReadableDatabase; draftLinks?: DraftLinksSource }>;

/** One read either way: the same rows by the unique published launch id (0148's partial index). */
const DRAFT_LINKS_SQL: Readonly<Record<DraftLinksSource, string>> = {
  primary: `
    SELECT published_launch_id AS launch_id, body ->> 'site' AS site, body ->> 'x_handle' AS x_handle, body ->> 'telegram' AS telegram
    FROM social_launch_drafts WHERE published_launch_id = ANY($1::text[])`,
  replica_view: `
    SELECT published_launch_id AS launch_id, site, x_handle, telegram
    FROM social_launch_draft_links WHERE published_launch_id = ANY($1::text[])`,
};

/** A row's links and the coin's latest trade, whatever the window. */
export type AppHomeDetails = Readonly<{ links: AppHomeLinks; lastTradeMs: number | null }>;

/** How many of a coin's newest trades the latest-trade probe reads before giving up on tiny ones (ours). */
export const APP_HOME_LAST_TRADE_SCAN = 50;

/**
 * The replica's half of the details read. With no visible trade kind the
 * latest-trade probe is left out. Otherwise it reads at most
 * `APP_HOME_LAST_TRADE_SCAN` of the coin's newest trades from the activity
 * `(coin_type, timestamp_ms DESC)` index and keeps the newest that is not
 * tiny, so a coin whose recent trades are all tiny never walks its history
 * (its `last_trade_ms` then falls back to the window's newest).
 */
const detailsSql = (withTrades: boolean) => `
    SELECT requested.coin_type, requested.launch_id, sale.site, sale.x_handle, sale.telegram, meta.description,
           ${withTrades ? "last_trade.timestamp_ms::text" : "NULL::text"} AS last_trade_ms
    FROM unnest($1::text[], $2::text[], $3::text[]) AS requested(coin_type, launch_id, presale_id)
    LEFT JOIN social_sale_metadata sale ON sale.presale_id = requested.presale_id
    LEFT JOIN chain_read_v1.coin_metadata meta ON meta.coin_type = requested.coin_type${withTrades ? `
    LEFT JOIN LATERAL (
      SELECT recent.timestamp_ms FROM (
        SELECT a.* FROM chain_read_v1.activity a
        WHERE a.coin_type = requested.coin_type AND a.kind = ANY($4::text[]) AND a.checkpoint <= $5::bigint
        ORDER BY a.timestamp_ms DESC LIMIT ${APP_HOME_LAST_TRADE_SCAN}
      ) recent
      WHERE NOT ${tinyTradeSql("recent")}
      ORDER BY recent.timestamp_ms DESC LIMIT 1
    ) last_trade ON TRUE` : ""}`;
const DETAILS_SQL = detailsSql(true);
const DETAILS_NO_TRADES_SQL = detailsSql(false);
assertChainReadThroughViews(DETAILS_SQL);
assertChainReadThroughViews(DETAILS_NO_TRADES_SQL);

/**
 * The page coins' links and latest trades (new SQL: no Discover stage carries
 * either; at most three columns' coins, each read by key).
 *
 * - Links: the creator's own (a curve's published launch draft, a sale's
 *   metadata), else the ones in the coin's on-chain description. The same
 *   sources and normalizers as the coin metadata read
 *   (`partner-api/v1/coin-metadata.ts`).
 * - Latest trade: the coin's newest visible buy or sell at or before the
 *   read's market checkpoint, tiny trades left out as the window counts do
 *   (`detailsSql`).
 *
 * Two rounds in parallel: the replica for everything but the launch drafts,
 * and the primary for those, by their unique published launch id. The
 * replica role cannot read `social_launch_drafts` (only `blast_web` holds a
 * grant, as `launch/details.ts` reads it), and a draft's other columns are
 * private, so the role stays as it is; a reader without a primary of the
 * same database opts into `draftLinks: "replica_view"`. The drafts are
 * optional: if their read fails, the rows keep their sale and on-chain links.
 */
export async function readAppHomeDetails(
  db: AppHomeDatabases,
  coins: readonly Readonly<{ coin_type: string; launch_id: string | null; presale_id: string | null }>[],
  read: Readonly<{ kinds: readonly string[]; marketCheckpoint: number }>,
): Promise<ReadonlyMap<string, AppHomeDetails>> {
  if (coins.length === 0) return new Map();
  const tradeKinds = read.kinds.filter((kind) => kind === "trade_buy" || kind === "trade_sell");
  const launchIds = [...new Set(coins.flatMap((coin) => (coin.launch_id === null ? [] : [coin.launch_id])))];
  const keys = [coins.map((coin) => coin.coin_type), coins.map((coin) => coin.launch_id), coins.map((coin) => coin.presale_id)];
  const [{ rows }, drafts] = await Promise.all([
    tradeKinds.length === 0
      ? db.replica.read<ReplicaDetailsRow>(DETAILS_NO_TRADES_SQL, keys)
      : db.replica.read<ReplicaDetailsRow>(DETAILS_SQL, [...keys, tradeKinds, read.marketCheckpoint]),
    launchIds.length === 0 ? [] : optionalSource("app_home_launch_drafts", async () => {
      const source = db.draftLinks ?? "primary";
      return (await (source === "primary" ? db.primary : db.replica).read<DraftRow>(DRAFT_LINKS_SQL[source], [launchIds])).rows;
    }, [] as DraftRow[]),
  ]);
  const draftOf = new Map(drafts.map((row) => [row.launch_id, row]));
  return new Map(rows.map((row) => {
    const draft = row.launch_id === null ? undefined : draftOf.get(row.launch_id);
    const links = linksOf({
      site: draft?.site ?? row.site, x_handle: draft?.x_handle ?? row.x_handle, telegram: draft?.telegram ?? row.telegram, description: row.description,
    });
    return [row.coin_type, { links, lastTradeMs: row.last_trade_ms === null ? null : Number(row.last_trade_ms) }];
  }));
}

/** The row's links; one the response schema would refuse (too long once encoded) is left out, not the whole answer. */
export function linksOf(row: LinkFields & { description: string | null }): AppHomeLinks {
  const chain = poolCoinMetadata(row.description ?? undefined).links;
  const onChain = (label: string) => fitting(httpsProjectUrl(chain.find((link) => link.label === label)?.url));
  const website = normalizeSaleLink(row.site ?? "");
  const x = normalizeXHandle(row.x_handle ?? "");
  const telegram = normalizeTelegram(row.telegram ?? "");
  return {
    x: x.ok && x.value ? `https://x.com/${x.value}` : onChain("X"),
    telegram: telegram.ok && telegram.value ? `https://t.me/${telegram.value}` : onChain("Telegram"),
    website: fitting(httpsProjectUrl(website.ok ? website.value : null)) ?? onChain("Website"),
  };
}

const fitting = (url: string | null | undefined) => (url && httpsUrlSchema.safeParse(url).success ? url : null);

const usd = (value: number | null) => (value === null || !Number.isFinite(value) ? null : Math.max(0, value).toFixed(2));

export function appHomeCoinOf(coin: HomeCoin, candidate: Candidate, details: AppHomeDetails | undefined, window: HomeWindow, heat: HeatCounts): AppHomeCoin {
  return {
    ...coin,
    activity: { ...coin.activity, window },
    market_cap_usd: coin.mobile_market?.market_cap_usd ?? usd(candidate.marketCapUsd),
    volume_usd: usd(candidate.inputs.volume) ?? "0.00",
    // A trade the details read missed (newer than its checkpoint) is still the window's newest.
    last_trade_ms: Math.max(details?.lastTradeMs ?? 0, candidate.lastTradeMs ?? 0) || null,
    // A sale's progress is its fill (`liveSaleRows`); a curve's its own.
    progress_bps: curveOf(candidate.facts)?.progress_bps ?? (candidate.facts.presale_id !== null ? candidate.progressBps ?? null : null),
    known_deployer: isKnownDeployer(candidate.facts),
    hot: isHot(heat),
    links: details?.links ?? NO_LINKS,
    pool_key: livePoolKey(candidate.facts),
  };
}

const isFiltered = (filters: AppHomeFilters, column: AppHomeColumn) => Object.keys(filters[column] ?? {}).length > 0;

export const hasUnfilteredLane = (filters: AppHomeFilters) => APP_HOME_COLUMNS.some((column) => !isFiltered(filters, column));

/**
 * `page`'s filtered lanes beside `board`'s other lanes, less the coins a filtered lane already shows. As fresh as the older of the two.
 * With New or Bonding filtered the two split at `APP_HOME_BONDING_MIN_BPS`, not the board's own lower split, so a curve between them
 * is in New: from the board's Bonding when New is not filtered, and nowhere when New's filter leaves it out.
 */
export function withUnfilteredLanes(page: AppHome, board: AppHome, filters: AppHomeFilters): AppHome {
  const filtered = APP_HOME_COLUMNS.filter((column) => isFiltered(filters, column));
  const keyOf = (coin: AppHomeCoin) => coin.presale_id ?? coin.coin_type;
  const shown = new Set(filtered.flatMap((column) => page.columns[column].map(keyOf)));
  const inBonding = (coin: AppHomeCoin) => (coin.progress_bps ?? 0) >= APP_HOME_BONDING_MIN_BPS;
  const { new: fresh, graduating, graduated } = board.columns;
  const others = isFiltered(filters, "new") || isFiltered(filters, "graduating")
    ? { new: [...graduating.filter((coin) => !inBonding(coin)), ...fresh].slice(0, APP_HOME_COLUMN_ROWS), graduating: graduating.filter(inBonding), graduated }
    : board.columns;
  const columns = Object.fromEntries(APP_HOME_COLUMNS.map((column) => [
    column, filtered.includes(column) ? page.columns[column] : others[column].filter((coin) => !shown.has(keyOf(coin))),
  ])) as Record<AppHomeColumn, AppHomeCoin[]>;
  const { clock_ms, as_of } = board.clock_ms < page.clock_ms ? board : page;
  return { ...page, clock_ms, as_of, columns };
}

/**
 * The app Home for one window from its three bases: each column's coins
 * assembled from its own base (as a Discover page is), their links and
 * latest trades in one more round, and their heat (`heat.ts`, the HOT flame)
 * in one more. The read is as fresh as its oldest base: `clock_ms` and
 * `as_of` are that base's; the flame reads the newest base's clock, since it
 * is a claim about now. With `filters`, only the lanes they filter have rows (`withUnfilteredLanes`).
 */
export async function readAppHome(
  db: AppHomeDatabases, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases, options: AppHomeOptions = {},
): Promise<AppHome> {
  const { filters } = options;
  const { columns: picks, lastTrades } = filters
    ? await readFilteredHomeColumns(db.replica, window, context, { curves: bases.new, all: bases.all, sales: bases.sales }, filters)
    : { columns: appHomeColumns(bases, window) };
  const columns = filters ? { ...picks, ...Object.fromEntries(APP_HOME_COLUMNS.filter((column) => !isFiltered(filters, column)).map((column) => [column, []])) } : picks;
  const baseOf: Readonly<Record<AppHomeColumn, HomeDiscoverBase>> = { new: bases.new, graduating: bases.graduating, graduated: bases.all };
  const oldest = APP_HOME_COLUMNS.map((column) => baseOf[column]).reduce((a, b) => (b.bounds.clockMs < a.bounds.clockMs ? b : a));
  const picked = APP_HOME_COLUMNS.flatMap((column) => columns[column]);
  const visible = visibleKinds(context.hiddenKinds);
  const newest = APP_HOME_COLUMNS.map((column) => baseOf[column].bounds)
    .reduce((a, b) => a.marketCheckpoint >= b.marketCheckpoint ? a : b);
  const { marketCheckpoint } = newest;
  // The flame asks what is happening now, so it reads from the newest base's clock, not the page's oldest.
  const heatClockMs = Math.max(...APP_HOME_COLUMNS.map((column) => baseOf[column].bounds.clockMs));
  const pickedTypes = picked.map(({ facts }) => facts.coin_type);
  // A lane's sales come from the sales base, so they are assembled with its commits, not the curves' trades.
  const saleBase = bases.sales;
  const fromSales = (column: AppHomeColumn, candidate: Candidate) => column !== "graduated" && saleBase !== undefined && candidate.facts.presale_id !== null;
  const assemble = (base: HomeDiscoverBase, candidates: readonly Candidate[], step: string) => {
    const { sides, span, bounds, kinds, dexVolumes, trackedMarkets } = base;
    return readStep("app_home", step, () => assembleCoins(db.replica, {
      read: "home_discover", candidates, sides, span, bounds, kinds, actors: { kind: "everyone" }, scope: "pool", context, dexVolumes, trackedMarkets,
    }), { window });
  };
  const [assembled, details, heat, creators, madeFor, pros, pastLines, metrics] = await Promise.all([
    Promise.all(APP_HOME_COLUMNS.map(async (column) => {
      const sales = columns[column].filter((candidate) => fromSales(column, candidate));
      const [coins, saleCoins] = await Promise.all([
        columns[column].length > sales.length ? assemble(baseOf[column], columns[column].filter((candidate) => !fromSales(column, candidate)), `assemble_${column}`) : [],
        saleBase && sales.length > 0 ? assemble(saleBase, sales, `assemble_${column}_sales`) : [],
      ]);
      return [...coins, ...saleCoins];
    })),
    readStep("app_home", "details", () => readAppHomeDetails(db, picked.map(({ facts }) => facts), { kinds: visible, marketCheckpoint }), { window }),
    // The flame is decoration and the board is the product: if the heat read fails, no row is hot and the page still answers.
    readStep("app_home", "heat", () => optionalSource("app_home_heat", () => readAppHomeHeat(db.replica, pickedTypes, {
      clockMs: heatClockMs, marketCheckpoint, kinds: visible,
    }), NO_HEAT_READ), { window }),
    // Creator and pro-trader facts are additions to the row: a failed read leaves them out, never the board.
    readStep("app_home", "creators", () => optionalSource("app_home_creators", () => readAppHomeCreators(db, pickedTypes), null), { window }),
    readStep("app_home", "made_for", () => optionalSource("app_home_made_for", () => readAppHomeMadeFor(db, picked.map(({ facts }) => facts)), null), { window }),
    readStep("app_home", "pro_traders", () => optionalSource("app_home_pro_traders", () => readProTraders(db.replica, pickedTypes), null), { window }),
    readStep("app_home", "past_lines", () => optionalSource("app_home_past_lines", () => readPastLines(db.replica, picked.map(({ facts }) => tradedPoolKeys(facts))), null), { window }),
    options.liveMetrics ? readAppHomeMetrics(db.replica, picked.map(({ facts }) => facts), newest, visible) : undefined,
  ]);
  const rows = Object.fromEntries(APP_HOME_COLUMNS.map((column, index) => {
    const byKey = new Map(assembled[index].map((coin) => [coin.presale_id ?? coin.coin_type, coin]));
    return [column, columns[column].flatMap((candidate) => {
      const coin = byKey.get(candidate.facts.presale_id ?? candidate.facts.coin_type);
      if (!coin) return [];
      const row = appHomeCoinOf(coin, candidate, details.get(coin.coin_type), window, heatOf(heat, coin.coin_type));
      return [{ ...row,
        ...metrics?.(row),
        ...(column === "graduated" && lastTrades && { last_trade_ms: Math.max(lastTrades.get(coin.coin_type) ?? 0, row.last_trade_ms ?? 0) || null }),
        ...(creators && { creator: creators.get(coin.coin_type) ?? null }),
        // A coin made for an X account has no creator wallet until that account claims it; then the wallet shows.
        ...(!creators?.has(coin.coin_type) && madeFor?.has(coin.coin_type) && { made_for: madeFor.get(coin.coin_type) }),
        ...(pros && { pro_traders: pros.get(coin.coin_type) ?? 0 }),
        ...pastLineOf(pastLines, row, oldest.bounds.clockMs),
      }];
    })];
  })) as Record<AppHomeColumn, AppHomeCoin[]>;
  return { window, clock_ms: oldest.bounds.clockMs, as_of: oldest.asOf, columns: rows };
}
