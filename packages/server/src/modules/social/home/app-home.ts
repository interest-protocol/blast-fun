import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsProjectUrl, poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import {
  APP_HOME_DEFAULT_WINDOW,
  APP_HOME_COLUMNS,
  type AppHome,
  type AppHomeColumn,
  type AppHomeCoin,
  type AppHomeLinks,
  httpsUrlSchema,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { appHomeFilterParams, parseAppHomeFilters, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { HOME_DEX_SIDES_PARAM, HOME_DEX_SWAPS_PARAM, isHomeWindow, type HomeCoin, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { normalizeSaleLink, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";
import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { tinyTradeSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { readStep } from "@blast/server/modules/social/read-steps.ts";
import { optionalSource, optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import {
  assembleCoins,
  livePoolKey,
  isFillingCurve,
  tradedPoolKeys,
  curveOf,
  isKnownDeployer,
  isPresaleNotTrading,
  type Candidate,
  type HomeDiscoverBase,
  type HomeReadContext,
} from "./coins.ts";
import { heatOf, isHot, readAppHomeHeat, type HeatCounts } from "./heat.ts";
import { ROW_ORDER, visibleKinds } from "./sql.ts";
import { creatorLineOf, readAppHomeCreators, readAppHomeMadeFor } from "./creator-facts.ts";
import { readProTraders } from "./pro-traders.ts";
import { readAppHomeMetrics } from "./app-home-metrics.ts";
import { pastLineOf, readPastLines } from "./past-lines.ts";
import { appHomeColumns, paidLaneCoins, readFilteredHomeBoards, type AppHomeBases, type HomeBoardColumns } from "./app-home-filtered.ts";

export type AppHomeOptions = Readonly<{ liveMetrics?: boolean; filters?: AppHomeFilters }>;

/** Count and side projections share a build. History and the lane filters change the build itself; `filters` is absent when none is on. */
export function parseAppHomeRequest(params: URLSearchParams): AppHomeOptions & { window: HomeWindow } {
  const flags: readonly string[] = [HOME_DEX_SWAPS_PARAM, HOME_DEX_SIDES_PARAM, "live_metrics"];
  const filters = laneFiltersOf(params);
  const filterParams = appHomeFilterParams(filters);
  // Liquidity is refused until #1934 reads it here: with no figure to compare, every coin would silently drop out.
  const unknown = [...params.keys()].find((name) => name !== "window" && (!filterParams.has(name) || name.endsWith("_liquidity")) && !flags.includes(name));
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
} & NewestTrade;
/** `place`: the trade's checkpoint, transaction and event, which order trades of one millisecond. */
type NewestTrade = Readonly<{ trade: NonNullable<AppHomeCoin["last_trade"]> | null; place: readonly number[] | null; hidden: boolean }>;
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
export type AppHomeDetails = Readonly<{ links: AppHomeLinks; lastTradeMs: number | null; lastTrade?: AppHomeCoin["last_trade"] }>;

const NO_SWAPS: ReadonlyMap<string, NewestTrade> = new Map();

/** How many of a coin's newest trades the latest-trade probe reads before giving up on tiny ones (ours). */
export const APP_HOME_LAST_TRADE_SCAN = 50;

/**
 * A coin's newest trade that is not tiny, among its newest `APP_HOME_LAST_TRADE_SCAN`, so a coin whose recent trades
 * are all tiny never walks its history. `hidden` when all of those are tiny and there may be older ones: the coin's
 * last real trade is then unknown. No row without a trade.
 */
const newestTradeSql = (rows: string, { side, usd, tiny }: Readonly<{ side: string; usd: string; tiny: string }>) => `LEFT JOIN LATERAL (
      SELECT scanned.tiny, scanned.place, jsonb_build_object('side', scanned.side, 'usd', scanned.usd, 'at_ms', scanned.at_ms) AS trade,
             scanned.tiny AND scanned.trades = ${APP_HOME_LAST_TRADE_SCAN} AS hidden
      FROM (
        SELECT recent.timestamp_ms AS at_ms, ${side} AS side, round(${usd}, 2)::text AS usd, ${tiny} AS tiny, count(*) OVER () AS trades,
               jsonb_build_array(recent.checkpoint, recent.tx_slot, recent.event_slot) AS place
        FROM (${rows} LIMIT ${APP_HOME_LAST_TRADE_SCAN}) recent
      ) scanned
      ORDER BY scanned.tiny, scanned.at_ms DESC, scanned.place DESC LIMIT 1
    ) newest ON TRUE`;

const NEWEST_TRADE = "CASE WHEN NOT newest.tiny THEN newest.trade END AS trade, newest.place, coalesce(newest.hidden, false) AS hidden";

/** The replica's half of the details read. With no visible trade kind the latest-trade probe is left out. */
const detailsSql = (withTrades: boolean) => `
    SELECT requested.coin_type, requested.launch_id, sale.site, sale.x_handle, sale.telegram, meta.description,
           ${withTrades ? NEWEST_TRADE : "NULL::jsonb AS trade, NULL::jsonb AS place, false AS hidden"}
    FROM unnest($1::text[], $2::text[], $3::text[]) AS requested(coin_type, launch_id, presale_id)
    LEFT JOIN social_sale_metadata sale ON sale.presale_id = requested.presale_id
    LEFT JOIN chain_read_v1.coin_metadata meta ON meta.coin_type = requested.coin_type${withTrades ? `
    ${newestTradeSql(`SELECT a.* FROM chain_read_v1.activity a
        WHERE a.coin_type = requested.coin_type AND a.kind = ANY($4::text[]) AND a.checkpoint <= $5::bigint
        ORDER BY ${ROW_ORDER("a")}`, {
      side: "CASE recent.kind WHEN 'trade_buy' THEN 'buy' ELSE 'sell' END", usd: tradeUsdSql("recent"), tiny: tinyTradeSql("recent"),
    })}` : ""}`;
const DETAILS_SQL = detailsSql(true);
const DETAILS_NO_TRADES_SQL = detailsSql(false);

/** The same coins' newest DEX swap, which the tape does not hold. */
const lastSwapsSql = (sided: boolean) => `
    SELECT requested.coin_type, ${NEWEST_TRADE}
    FROM unnest($1::text[]) AS requested(coin_type)
    ${newestTradeSql(`SELECT s.* FROM chain_read_v1.dex_swap_volume s
        WHERE s.coin_type = requested.coin_type AND s.checkpoint <= $2::bigint AND s.venue IN ('cetus', 'bluefin')
        ORDER BY s.timestamp_ms DESC, s.checkpoint DESC, s.tx_slot DESC, s.event_slot DESC`, {
      side: sided ? "CASE WHEN recent.trade_side IN ('buy', 'sell') THEN recent.trade_side END" : "NULL::text",
      usd: "recent.usd_value", tiny: `coalesce(recent.usd_value < ${TINY_TRADE_USD}, false)`,
    })}`;
const LAST_SWAPS_SQL = { sided: lastSwapsSql(true), unsided: lastSwapsSql(false) } as const;
[DETAILS_SQL, DETAILS_NO_TRADES_SQL, ...Object.values(LAST_SWAPS_SQL)].forEach(assertChainReadThroughViews);

/** The later of the tape's trade and the pools' swap; none when a newer real one may stand behind tiny ones. */
function newestTrade(...found: readonly (NewestTrade | undefined)[]): AppHomeCoin["last_trade"] {
  if (found.some((one) => one?.hidden)) return undefined;
  return found.flatMap((one) => one?.trade ? [{ trade: one.trade, at: [one.trade.at_ms, ...one.place ?? []] }] : []).toSorted((a, b) => later(b.at, a.at))[0]?.trade;
}

/** Which of two trades is later, by time and then by place on the chain. */
const later = (a: readonly number[], b: readonly number[]) => a.map((part, index) => part - (b[index] ?? 0)).find((gap) => gap !== 0) ?? 0;

/** `swaps`: whether the DEX swaps can be read, and whether they carry their side. */
type AppHomeDetailsRead = Readonly<{ kinds: readonly string[]; marketCheckpoint: number; swaps?: "sided" | "unsided" }>;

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
 *   (`newestTradeSql`). `lastTrade` is that trade with its side and dollars, or a newer DEX swap: a quiet coin's
 *   row shows it where its volume would be. `lastTradeMs` stays the tape's own, which every sort reads.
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
  read: AppHomeDetailsRead,
): Promise<ReadonlyMap<string, AppHomeDetails>> {
  if (coins.length === 0) return new Map();
  const tradeKinds = read.kinds.filter((kind) => kind === "trade_buy" || kind === "trade_sell");
  const launchIds = [...new Set(coins.flatMap((coin) => (coin.launch_id === null ? [] : [coin.launch_id])))];
  const keys = [coins.map((coin) => coin.coin_type), coins.map((coin) => coin.launch_id), coins.map((coin) => coin.presale_id)];
  // Swaps count both sides, so a reader shown one side alone gets the tape's trades only.
  const swapsSql = read.swaps && tradeKinds.length === 2 ? LAST_SWAPS_SQL[read.swaps] : null;
  const [{ rows }, swaps, drafts] = await Promise.all([
    tradeKinds.length === 0
      ? db.replica.read<ReplicaDetailsRow>(DETAILS_NO_TRADES_SQL, keys)
      : db.replica.read<ReplicaDetailsRow>(DETAILS_SQL, [...keys, tradeKinds, read.marketCheckpoint]),
    // One figure on a quiet row: late or failed, the board goes without it.
    swapsSql === null ? NO_SWAPS : optionalWithinBudget("app_home_last_swaps", async () => {
      const { rows } = await db.replica.read<NewestTrade & { coin_type: string }>(swapsSql, [keys[0], read.marketCheckpoint]);
      return new Map(rows.map((row) => [row.coin_type, row]));
    }, 1_000, null),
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
    const lastTrade = swaps === null ? undefined : newestTrade(row, swaps.get(row.coin_type));
    return [row.coin_type, { links, lastTradeMs: row.trade?.at_ms ?? null, ...(lastTrade && { lastTrade }) }];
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
    ...(details?.lastTrade && { last_trade: details.lastTrade }),
    // A sale's progress is its fill (`raisingSales`); a curve's its own.
    progress_bps: curveOf(candidate.facts)?.progress_bps ?? (candidate.facts.presale_id !== null ? candidate.progressBps ?? null : null),
    known_deployer: isKnownDeployer(candidate.facts),
    ...(candidate.facts.allowlisted != null && isPresaleNotTrading(candidate.facts) ? { allowlisted: candidate.facts.allowlisted } : {}),
    hot: isHot(heat),
    links: details?.links ?? NO_LINKS,
    pool_key: livePoolKey(candidate.facts),
  };
}

/**
 * A filling curve's own buys and sells in the window, tiny ones too, from the sides its base already read. Undefined for
 * any other coin (`dex_swaps` has its split), with a trade kind hidden, on rows cached before `curve_n`, and without a
 * trade: the base picks its coins and their sides in two reads, so no rows is no proof of a quiet window.
 */
export function curveTradesOf(facts: Candidate["facts"], { sides, kinds }: Pick<HomeDiscoverBase, "sides" | "kinds">): AppHomeCoin["curve_trades"] {
  if (!isFillingCurve(facts) || !kinds.includes("trade_buy") || !kinds.includes("trade_sell")) return undefined;
  const id = facts.presale_id ?? facts.coin_type;
  const counts = { trade_buy: 0, trade_sell: 0 };
  for (const { sale, kind, curve_n } of sides) {
    if (sale !== id || (kind !== "trade_buy" && kind !== "trade_sell")) continue;
    if (curve_n === undefined) return undefined;
    counts[kind] += Number(curve_n);
  }
  return counts.trade_buy + counts.trade_sell > 0 ? { buys: counts.trade_buy, sells: counts.trade_sell } : undefined;
}

type LiveOptions = Pick<AppHomeOptions, "liveMetrics">;

/** The app Home for one window from its bases. */
export async function readAppHome(
  db: AppHomeDatabases, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases, options: LiveOptions = {},
): Promise<AppHome> {
  const [board] = await assembleBoards(db, window, context, bases, [{ columns: appHomeColumns(bases, window), paid: paidLaneCoins(bases) }], options);
  return board!;
}

/**
 * A filtered board for each of `filters`, in one build: a coin on several of them is read once, and however many
 * there are, the build sends the reads of one. A board whose own filter cannot be read fails alone.
 */
export async function readFilteredAppHomes(
  db: AppHomeDatabases, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases, filters: readonly AppHomeFilters[], options: LiveOptions = {},
): Promise<readonly PromiseSettledResult<AppHome>[]> {
  const read = await Promise.allSettled(readFilteredHomeBoards(db.replica, window, context, bases, filters));
  const picked = read.flatMap((board) => (board.status === "fulfilled" ? [board.value] : []));
  const built = picked.length === 0 ? [] : await assembleBoards(db, window, context, bases, picked, options);
  return read.map((board) => (board.status === "fulfilled" ? { status: "fulfilled", value: built[picked.indexOf(board.value)]! } : board));
}

/**
 * The app Homes of one window from the same bases: each column's coins
 * assembled from its own base (as a Discover page is; columns of one base together), their links and
 * latest trades in one more round, and their heat (`heat.ts`, the HOT flame)
 * in one more. The read is as fresh as its oldest base: `clock_ms` and
 * `as_of` are that base's; the flame reads the newest base's clock, since it
 * is a claim about now.
 */
async function assembleBoards(
  db: AppHomeDatabases, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases, boards: readonly HomeBoardColumns[], options: LiveOptions,
): Promise<readonly AppHome[]> {
  const baseOf: Readonly<Record<AppHomeColumn, HomeDiscoverBase>> = { new: bases.curves, graduating: bases.curves, graduated: bases.all };
  const oldest = APP_HOME_COLUMNS.map((column) => baseOf[column]).reduce((a, b) => (b.bounds.clockMs < a.bounds.clockMs ? b : a));
  const visible = visibleKinds(context.hiddenKinds);
  const newest = APP_HOME_COLUMNS.map((column) => baseOf[column].bounds)
    .reduce((a, b) => a.marketCheckpoint >= b.marketCheckpoint ? a : b);
  const { marketCheckpoint } = newest;
  // The flame asks what is happening now, so it reads from the newest base's clock, not the page's oldest.
  const heatClockMs = Math.max(...APP_HOME_COLUMNS.map((column) => baseOf[column].bounds.clockMs));
  // A lane's sales, and a paid coin that the lane's own base leaves out, come from the sales base: they are assembled
  // with its commits and trades.
  const own = new Map(APP_HOME_COLUMNS.map((column) => [column, new Set(baseOf[column].candidates)]));
  const sourceOf = (column: AppHomeColumn, candidate: Candidate) =>
    bases.sales !== undefined && !own.get(column)!.has(candidate) ? bases.sales : baseOf[column];
  const assemble = (base: HomeDiscoverBase, candidates: readonly Candidate[], step: string) => {
    const { sides, span, bounds, kinds, dexVolumes, trackedMarkets } = base;
    return readStep("app_home", step, () => assembleCoins(db.replica, {
      read: "home_discover", candidates, sides, span, bounds, kinds, actors: { kind: "everyone" }, scope: "pool", context, dexVolumes, trackedMarkets,
    }), { window });
  };
  // Lanes of one base are assembled together, each coin once: New and Bonding share the filling curves, both
  // lanes the sales, and the boards of one build most of their coins. A row is the same on every board that shows it.
  const shown = boards.flatMap(({ columns, paid = [] }) => [
    ...APP_HOME_COLUMNS.flatMap((column) => columns[column].map((candidate) => ({ column, candidate }))), ...paid,
  ]).map(({ column, candidate }) => ({ column, candidate, source: sourceOf(column, candidate) }));
  const bySource = [...Map.groupBy(shown, ({ source }) => source)].map(([source, lanes]) =>
    [source, [...new Map(lanes.map((row) => [keyOf(row.candidate), row])).values()]] as const);
  const picked = bySource.flatMap(([, lanes]) => lanes.map(({ candidate }) => candidate));
  const pickedTypes = picked.map(({ facts }) => facts.coin_type);
  const [metrics, assembled, details, heat, creators, madeFor, pros, pastLines] = await Promise.all([
    // First, so its budget is not spent behind the board's other reads when they take turns (`limitedReads`).
    options.liveMetrics ? readAppHomeMetrics(db.replica, picked.map(({ facts }) => facts), newest, visible, context.trackedPoolMarket) : undefined,
    Promise.all(bySource.map(async ([source, lanes]) => {
      const step = `assemble_${[...new Set(lanes.map(({ column }) => column))].join("_")}${source === bases.sales ? "_sales" : ""}`;
      const coins = await assemble(source, lanes.map(({ candidate }) => candidate), step);
      return [source, new Map(coins.map((coin) => [coin.presale_id ?? coin.coin_type, coin]))] as const;
    })).then((entries) => new Map(entries)),
    readStep("app_home", "details", () => readAppHomeDetails(db, picked.map(({ facts }) => facts), {
      kinds: visible, marketCheckpoint, ...(newest.dexClockMs !== undefined && { swaps: newest.hasDexTradeSides ? "sided" : "unsided" }),
    }), { window }),
    // The flame is decoration and the board is the product: if the heat read fails, no row is hot and the page still answers.
    readStep("app_home", "heat", () => optionalSource("app_home_heat", () => readAppHomeHeat(db.replica, pickedTypes, {
      clockMs: heatClockMs, marketCheckpoint, kinds: visible,
    }), NO_HEAT_READ), { window }),
    // Creator and pro-trader facts are additions to the row: a failed read leaves them out, never the board.
    readStep("app_home", "creators", () => optionalSource("app_home_creators", () => readAppHomeCreators(db, pickedTypes), null), { window }),
    readStep("app_home", "made_for", () => optionalSource("app_home_made_for", () => readAppHomeMadeFor(db, picked.map(({ facts }) => facts)), null), { window }),
    readStep("app_home", "pro_traders", () => optionalSource("app_home_pro_traders", () => readProTraders(db.replica, pickedTypes), null), { window }),
    readStep("app_home", "past_lines", () => optionalSource("app_home_past_lines", () => readPastLines(db.replica, picked.map(({ facts }) => tradedPoolKeys(facts))), null), { window }),
  ]);
  const rowsOf = (column: AppHomeColumn, candidate: Candidate, lastTrades?: ReadonlyMap<string, number>): AppHomeCoin[] => {
    const source = sourceOf(column, candidate);
    const coin = assembled.get(source)?.get(keyOf(candidate));
    if (!coin) return [];
    const row = appHomeCoinOf(coin, candidate, details.get(coin.coin_type), window, heatOf(heat, coin.coin_type));
    const curveTrades = curveTradesOf(candidate.facts, source);
    return [{ ...row,
      ...metrics?.(row),
      ...(curveTrades && { curve_trades: curveTrades }),
      ...(column === "graduated" && lastTrades && { last_trade_ms: Math.max(lastTrades.get(coin.coin_type) ?? 0, row.last_trade_ms ?? 0) || null }),
      ...creatorLineOf(coin.coin_type, creators, madeFor),
      ...(pros && { pro_traders: pros.get(coin.coin_type) ?? 0 }),
      ...pastLineOf(pastLines, row, oldest.bounds.clockMs),
    }];
  };
  return boards.map(({ columns, lastTrades, paid = [] }) => {
    const rows = Object.fromEntries(APP_HOME_COLUMNS.map((column) =>
      [column, columns[column].flatMap((candidate) => rowsOf(column, candidate, lastTrades))])) as Record<AppHomeColumn, AppHomeCoin[]>;
    const promoted = paid.flatMap(({ column, candidate, endsAtMs }) => rowsOf(column, candidate).map((row) => ({ ...row, promoted_until_ms: endsAtMs })));
    return { window, clock_ms: oldest.bounds.clockMs, as_of: oldest.asOf, columns: rows, ...(promoted.length > 0 && { promoted }) };
  });
}
