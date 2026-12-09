import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsProjectUrl, poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import {
  APP_HOME_COLUMN_ROWS,
  APP_HOME_COLUMNS,
  APP_HOME_PROGRESS_CUT_BPS,
  type AppHome,
  type AppHomeColumn,
  type AppHomeCoin,
  type AppHomeLinks,
  httpsUrlSchema,
  withoutQuietChange,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { matchesAppHomeLaneFilter, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { HOME_DEFAULT_QUERY, type HomeCoin, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { normalizeSaleLink, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";
import { tinyTradeSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { readStep } from "@blast/server/modules/social/read-steps.ts";
import { optionalSource, optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import {
  assembleCoins,
  curveOf,
  isGraduated,
  isKnownDeployer,
  livePoolKey,
  selectHomeDiscoverPage,
  settledPriceOf,
  type Candidate,
  type HomeDiscoverBase,
  type HomeReadContext,
} from "./coins.ts";
import { fdvOf, readSupplies, supplyOf } from "./fdv.ts";
import { readHomeRecentVolumes } from "./dex-volume.ts";
import { heatOf, isHot, readAppHomeHeat, type HeatCounts } from "./heat.ts";
import { pageOf } from "./rank.ts";
import { visibleKinds, type HomeBounds } from "./sql.ts";
import { readAppHomeCreators, readAppHomeMadeFor } from "./creator-facts.ts";
import { readProTraders } from "./pro-traders.ts";

/**
 * The base each column reads: Discover's New (the newest `HOME_NEW_LIMIT`
 * launches of the last `HOME_NEW_SPAN_MS`), the app Home's own Graduating
 * base (`APP_GRADUATING_BASE`), and Discover's whole list.
 */
export type AppHomeBases = Readonly<{ new: HomeDiscoverBase; graduating: HomeDiscoverBase; all: HomeDiscoverBase }>;
type ColumnBase = Pick<HomeDiscoverBase, "candidates" | "bounds">;

/**
 * The three columns' coins from their bases (rules in `contracts/app-home.ts`):
 * New is the newest live curves under `APP_HOME_PROGRESS_CUT_BPS`, Graduating
 * the fullest curves its base holds (no progress floor), Graduated
 * Discover's Graduated stage by Trending. A curve whose
 * target is unknown has no progress and is in neither curve column.
 *
 * A coin shows in one column only. Past the cut it stays in its furthest column
 * (Graduated, then Graduating, then New) and the nearer one fills from the coins
 * after it; the bases are cached apart, so one can still read a curve under the
 * cut while another reads it over. Under the cut the curve is New's — the cut is
 * what moves a curve out of New — and Graduating fills with the next fullest.
 */
export function appHomeColumns(
  bases: Readonly<{ new: ColumnBase; graduating: ColumnBase; all: ColumnBase }>,
  window: HomeWindow,
  filters: AppHomeFilters = {},
  observations?: Readonly<{
    holders: Partial<Record<AppHomeColumn, ReadonlyMap<string, number>>>;
    lastTrades?: ReadonlyMap<string, number>;
    presaleCaps?: ReadonlyMap<string, number>;
  }>,
): Readonly<Record<AppHomeColumn, readonly Candidate[]>> {
  const matches = (column: AppHomeColumn, base: ColumnBase) => (candidate: Candidate) => matchesAppHomeLaneFilter(filters[column], {
    marketCapUsd: observations?.presaleCaps?.get(keyOf(candidate)) ?? candidate.marketCapUsd,
    holders: observations?.holders[column] ? observations.holders[column].get(candidate.coinType) ?? null : candidate.holders ?? null,
    volumeUsd: candidate.inputs.volume,
    verified: isKnownDeployer(candidate.facts),
    launchedMs: candidate.launchedMs,
    progressBps: candidate.progressBps ?? null,
    lastTradeMs: observations?.lastTrades && column === "graduated"
      ? observations.lastTrades.get(candidate.coinType) ?? null
      : candidate.lastTradeMs ?? null,
  }, base.bounds.clockMs);
  const all = filters.graduated ? { ...bases.all, candidates: bases.all.candidates.filter(matches("graduated", bases.all)) } : bases.all;
  const graduated = selectHomeDiscoverPage(all, {
    ...HOME_DEFAULT_QUERY, window, stage: "graduated", sort: "relevant", limit: APP_HOME_COLUMN_ROWS, page: 1,
  }, null).page;
  const shown = new Set(graduated.map(keyOf));
  // A graduated coin can keep an old curve pool row that still reads live; it is never a curve to fill,
  // wherever Graduated ranks it and whatever key its row carries.
  const moved = new Set(bases.all.candidates.filter(({ facts }) => isGraduated(facts)).map(({ facts }) => facts.coin_type));
  const filling = (candidate: Candidate) => !moved.has(candidate.facts.coin_type);
  // The base holds the fullest curves, fullest first; a coin Graduated already shows is gone from it.
  // Every live curve qualifies, traded today or not: a rule on the last trade emptied the column a day
  // after a lone curve's last trade and refilled it on the next one.
  const graduating = bases.graduating.candidates
    .filter((candidate) => candidate.progressBps != null && !shown.has(keyOf(candidate)) && filling(candidate));
  // Every curve past the cut leaves New, also one ranked below Graduating's 20 rows.
  for (const candidate of graduating) {
    if ((candidate.progressBps ?? 0) >= APP_HOME_PROGRESS_CUT_BPS) shown.add(keyOf(candidate));
  }
  const fresh = bases.new.candidates.filter((candidate) =>
    candidate.facts.curve_lifecycle === "live" && candidate.progressBps != null
      && candidate.progressBps < APP_HOME_PROGRESS_CUT_BPS && !shown.has(keyOf(candidate)) && filling(candidate));
  const newPage = pageOf(filters.new ? fresh.filter(matches("new", bases.new)) : fresh, "newest", null, APP_HOME_COLUMN_ROWS).page;
  // What New shows under the cut is New's alone, so neither column repeats the other's row.
  const listed = new Set(newPage.map(keyOf));
  const matchesGraduating = matches("graduating", bases.graduating);
  return {
    new: newPage,
    graduating: pageOf(graduating.filter((candidate) => !listed.has(keyOf(candidate)) && (!filters.graduating || matchesGraduating(candidate))), "progress", null, APP_HOME_COLUMN_ROWS).page,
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
export type AppHomeDatabases = Readonly<{ replica: ReadableDatabase; primary?: ReadableDatabase; draftLinks?: DraftLinksSource }>;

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

/** The primary's drafts are optional: a slow read must not hold the details open. */
const DRAFTS_BUDGET_MS = 1_000;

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
 * same database opts into `draftLinks: "replica_view"`. On the primary the
 * drafts are optional: if their read fails or runs late, the rows keep their
 * sale and on-chain links. Through the view they are a plain replica read: it
 * shares the caller's connection (the publisher's one-connection transaction),
 * so a budget would also count the statements queued ahead of it, and a
 * swallowed error would leave the transaction aborted for every later read.
 */
export async function readAppHomeDetails(
  db: AppHomeDatabases,
  coins: readonly Readonly<{ coin_type: string; launch_id: string | null; presale_id: string | null }>[],
  read: Readonly<{ kinds: readonly string[]; marketCheckpoint: number }>,
): Promise<ReadonlyMap<string, AppHomeDetails>> {
  if (coins.length === 0) return new Map();
  const tradeKinds = read.kinds.filter((kind) => kind === "trade_buy" || kind === "trade_sell");
  const source = db.draftLinks ?? "primary";
  const draftsDb = source === "primary" ? db.primary : db.replica;
  const launchIds = [...new Set(coins.flatMap((coin) => (coin.launch_id === null ? [] : [coin.launch_id])))];
  const keys = [coins.map((coin) => coin.coin_type), coins.map((coin) => coin.launch_id), coins.map((coin) => coin.presale_id)];
  const [{ rows }, drafts] = await Promise.all([
    tradeKinds.length === 0
      ? db.replica.read<ReplicaDetailsRow>(DETAILS_NO_TRADES_SQL, keys)
      : db.replica.read<ReplicaDetailsRow>(DETAILS_SQL, [...keys, tradeKinds, read.marketCheckpoint]),
    launchIds.length === 0 || !draftsDb ? [] : source === "replica_view"
      ? draftsDb.read<DraftRow>(DRAFT_LINKS_SQL[source], [launchIds]).then((result) => result.rows)
      : optionalWithinBudget("app_home_launch_drafts",
        async () => (await draftsDb.read<DraftRow>(DRAFT_LINKS_SQL[source], [launchIds])).rows, DRAFTS_BUDGET_MS, [] as DraftRow[]),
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
    progress_bps: curveOf(candidate.facts)?.progress_bps ?? null,
    known_deployer: isKnownDeployer(candidate.facts),
    hot: isHot(heat),
    links: details?.links ?? NO_LINKS,
    pool_key: livePoolKey(candidate.facts),
  };
}

const FILTER_HOLDERS_SQL = `
  SELECT requested.coin_type, latest.holders::text AS holders
  FROM unnest($1::text[]) AS requested(coin_type)
  CROSS JOIN LATERAL (
    SELECT h.holders FROM chain_read_v1.coin_holder_history h
    WHERE h.coin_type = requested.coin_type AND h.checkpoint <= $2::bigint AND h.timestamp_ms <= $3::bigint
    ORDER BY h.checkpoint DESC LIMIT 1
  ) latest`;
assertChainReadThroughViews(FILTER_HOLDERS_SQL);

async function readFilterHolders(db: ReadableDatabase, base: HomeDiscoverBase, column: AppHomeColumn): Promise<ReadonlyMap<string, number>> {
  const relevant = base.candidates.filter(({ facts }) => {
    if (column === "graduated") return isGraduated(facts);
    return facts.curve_lifecycle === "live" || facts.curve_lifecycle === "migration_ready";
  });
  const coins = [...new Set(relevant.map(({ coinType }) => coinType))];
  if (!coins.length) return new Map();
  const { rows } = await db.read<{ coin_type: string; holders: string }>(FILTER_HOLDERS_SQL, [coins, base.bounds.marketCheckpoint, base.bounds.clockMs]);
  return new Map(rows.map(({ coin_type, holders }) => [coin_type, Number(holders)]));
}

const RECENT_TRADES_SQL = `
  SELECT requested.coin_type, latest.timestamp_ms::text AS timestamp_ms
  FROM unnest($1::text[]) AS requested(coin_type)
  CROSS JOIN LATERAL (
    SELECT a.timestamp_ms FROM chain_read_v1.activity a
    WHERE a.coin_type = requested.coin_type AND a.timestamp_ms >= $2::bigint AND a.timestamp_ms <= $3::bigint
      AND a.checkpoint <= $4::bigint AND a.kind = ANY($5::text[]) AND NOT ${tinyTradeSql("a")}
    ORDER BY a.timestamp_ms DESC LIMIT 1
  ) latest`;
assertChainReadThroughViews(RECENT_TRADES_SQL);

async function readRecentTrades(db: ReadableDatabase, base: HomeDiscoverBase, seconds: number): Promise<ReadonlyMap<string, number>> {
  const kinds = base.kinds.filter((kind) => kind === "trade_buy" || kind === "trade_sell");
  if (kinds.length === 0) return new Map();
  const { clockMs, marketCheckpoint } = base.bounds;
  const coins = base.candidates.filter(({ facts }) => isGraduated(facts)).map(({ coinType }) => coinType);
  if (!coins.length) return new Map();
  const { rows } = await db.read<{ coin_type: string; timestamp_ms: string }>(RECENT_TRADES_SQL, [coins, clockMs - seconds * 1_000, clockMs, marketCheckpoint, kinds]);
  return new Map(rows.map(({ coin_type, timestamp_ms }) => [coin_type, Number(timestamp_ms)]));
}

/**
 * The app Home for one window from its three bases: each column's coins
 * assembled from its own base (as a Discover page is), their links and
 * latest trades in one more round, and their heat (`heat.ts`, the HOT flame)
 * in one more. The read is as fresh as its oldest base: `clock_ms` and
 * `as_of` are that base's; the flame reads the newest base's clock, since it
 * is a claim about now.
 */
export async function readAppHome(db: AppHomeDatabases, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases, filters: AppHomeFilters = {}): Promise<AppHome> {
  const baseOf: Readonly<Record<AppHomeColumn, HomeDiscoverBase>> = { new: bases.new, graduating: bases.graduating, graduated: bases.all };
  const seconds = filters.graduated?.trade_seconds;
  const cap = filters.graduated;
  const missingSupplies = context.terms && cap && (cap.min_cap !== undefined || cap.max_cap !== undefined)
    ? bases.all.candidates.filter(({ facts }) => isGraduated(facts) && facts.presale_id !== null
      && facts.total_supply === null && facts.supply === null && settledPriceOf(facts, context.nowMs) !== null)
    : [];
  const terms = context.terms;
  const [lastTrades, holderEntries, presaleSupplies] = await Promise.all([
    seconds === undefined ? undefined : readStep("app_home", "filter_recent_trades",
      () => readRecentTrades(db.replica, bases.all, seconds), { window }),
    Promise.all(APP_HOME_COLUMNS.filter((column) => filters[column]?.min_holders !== undefined).map(async (column) =>
      [column, await readStep("app_home", "filter_holders", () => readFilterHolders(db.replica, baseOf[column], column), { window })] as const)),
    terms && missingSupplies.length > 0
      ? readStep("app_home", "filter_presale_supplies",
        () => readSupplies(terms, missingSupplies.map(({ facts }) => facts.presale_id!), context.signal, 8), { window })
      : undefined,
  ]);
  const presaleCaps = new Map(missingSupplies.flatMap(({ facts }) => {
    const id = facts.presale_id!;
    const total = facts.supply ?? presaleSupplies?.get(id)?.supply.total ?? null;
    const price = settledPriceOf(facts, context.nowMs)?.price ?? null;
    const capUsd = fdvOf(price, supplyOf(total, facts.escrowed)?.circulating ?? null, facts.sale_decimals);
    return capUsd === null ? [] : [[id, Number(capUsd)] as const];
  }));
  const columns = appHomeColumns(bases, window, filters, { holders: Object.fromEntries(holderEntries), lastTrades, presaleCaps });
  const oldest = APP_HOME_COLUMNS.map((column) => baseOf[column]).reduce((a, b) => (b.bounds.clockMs < a.bounds.clockMs ? b : a));
  const picked = APP_HOME_COLUMNS.flatMap((column) => columns[column]);
  const visible = visibleKinds(context.hiddenKinds);
  const marketCheckpoint = maxCheckpoint(APP_HOME_COLUMNS.map((column) => baseOf[column].bounds));
  // The flame asks what is happening now, so it reads from the newest base's clock, not the page's oldest.
  const heatClockMs = Math.max(...APP_HOME_COLUMNS.map((column) => baseOf[column].bounds.clockMs));
  const pickedTypes = picked.map(({ facts }) => facts.coin_type);
  const [assembled, details, heat, recentVolume, creators, madeFor, pros] = await Promise.all([
    Promise.all(APP_HOME_COLUMNS.map((column) => {
      const { sides, span, bounds, kinds, dexVolumes, trackedMarkets } = baseOf[column];
      return readStep("app_home", `assemble_${column}`, () => assembleCoins(db.replica, {
        read: "home_discover", candidates: columns[column], sides, span, bounds, kinds, actors: { kind: "everyone" }, scope: "pool", context, dexVolumes, trackedMarkets,
        presaleSupplies: column === "graduated" ? presaleSupplies : undefined,
      }), { window });
    })),
    readStep("app_home", "details", () => readAppHomeDetails(db, picked.map(({ facts }) => facts), { kinds: visible, marketCheckpoint }), { window }),
    // The flame is decoration and the board is the product: if the heat read fails, no row is hot and the page still answers.
    readStep("app_home", "heat", () => optionalSource("app_home_heat", () => readAppHomeHeat(db.replica, pickedTypes, {
      clockMs: heatClockMs, marketCheckpoint, kinds: visible,
    }), NO_HEAT_READ), { window }),
    context.includeRecentVolume
      ? readStep("app_home", "recent_volume", () => readHomeRecentVolumes(db.replica,
          picked.map(({ facts }) => facts), oldest.bounds, visible), { window })
      : undefined,
    // Creator and pro-trader facts are additions to the row: a failed read leaves them out, never the board.
    readStep("app_home", "creators", () => optionalSource("app_home_creators", () => readAppHomeCreators(db, pickedTypes), null), { window }),
    readStep("app_home", "made_for", () => optionalSource("app_home_made_for", () => readAppHomeMadeFor(db, picked.map(({ facts }) => facts)), null), { window }),
    readStep("app_home", "pro_traders", () => optionalSource("app_home_pro_traders", () => readProTraders(db.replica, pickedTypes), null), { window }),
  ]);
  const rows = Object.fromEntries(APP_HOME_COLUMNS.map((column, index) => {
    const byKey = new Map(assembled[index].map((coin) => [coin.presale_id ?? coin.coin_type, coin]));
    return [column, columns[column].flatMap((candidate) => {
      const coin = byKey.get(candidate.facts.presale_id ?? candidate.facts.coin_type);
      if (!coin) return [];
      const row = appHomeCoinOf(coin, candidate, details.get(coin.coin_type), window, heatOf(heat, coin.coin_type));
      const matchedTrade = column === "graduated" ? lastTrades?.get(coin.coin_type) : undefined;
      const shortVolume = recentVolume?.get(coin.coin_type);
      return [withoutQuietChange({ ...row,
        ...(matchedTrade === undefined ? {} : { last_trade_ms: Math.max(matchedTrade, row.last_trade_ms ?? 0) }),
        ...(shortVolume && { volume_5m: shortVolume }),
        ...(creators && { creator: creators.get(coin.coin_type) ?? null }),
        // A coin made for an X account has no creator wallet until that account claims it; then the wallet shows.
        ...(!creators?.has(coin.coin_type) && madeFor?.has(coin.coin_type) && { made_for: madeFor.get(coin.coin_type) }),
        ...(pros && { pro_traders: pros.get(coin.coin_type) ?? 0 }),
      }, oldest.bounds.clockMs)];
    })];
  })) as Record<AppHomeColumn, AppHomeCoin[]>;
  return { window, clock_ms: oldest.bounds.clockMs, as_of: oldest.asOf, columns: rows };
}

/** The newest market checkpoint the bases read: the latest trade is never older than a column's own. */
const maxCheckpoint = (bounds: readonly HomeBounds[]) => Math.max(...bounds.map((bound) => bound.marketCheckpoint));
