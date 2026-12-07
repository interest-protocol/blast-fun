import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsProjectUrl, poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import {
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
import { HOME_DEFAULT_QUERY, HOME_DEX_SIDES_PARAM, HOME_DEX_SWAPS_PARAM, HOME_LIVE_METRICS_PARAM, isHomeWindow, type HomeCoin, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { normalizeSaleLink, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";
import { tinyTradeSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { readStep } from "@blast/server/modules/social/read-steps.ts";
import { optionalSource } from "@blast/server/modules/social/optional-source.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import {
  assembleCoins,
  curveOf,
  isKnownDeployer,
  livePoolKey,
  selectHomeDiscoverPage,
  type Candidate,
  type HomeDiscoverBase,
  type HomeReadContext,
} from "./coins.ts";
import { heatOf, isHot, readAppHomeHeat, type HeatCounts } from "./heat.ts";
import { pageOf } from "./rank.ts";
import { visibleKinds, type HomeBounds } from "./sql.ts";

/**
 * `window`: absent is `APP_HOME_DEFAULT_WINDOW`; once, one of `HOME_WINDOWS`.
 * Readers can opt into DEX counts, their buy/sell split, and holder history. Refuse unknown or duplicate options.
 */
export function parseAppHomeWindow(params: URLSearchParams): HomeWindow {
  const flags = [HOME_DEX_SWAPS_PARAM, HOME_DEX_SIDES_PARAM, HOME_LIVE_METRICS_PARAM];
  const unknown = [...params.keys()].find((name) => name !== "window" && !flags.some(flag => flag === name));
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
  if (windows.length === 0) return APP_HOME_DEFAULT_WINDOW;
  if (windows.length > 1 || !isHomeWindow(windows[0])) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "window" } });
  return windows[0];
}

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
 * the fullest curves its base holds (no floor: the column answers "closest to
 * graduating"), Graduated Discover's Graduated stage by Trending. A curve whose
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
): Readonly<Record<AppHomeColumn, readonly Candidate[]>> {
  const graduated = selectHomeDiscoverPage(bases.all, {
    ...HOME_DEFAULT_QUERY, window, stage: "graduated", sort: "relevant", limit: APP_HOME_COLUMN_ROWS, page: 1,
  }, null).page;
  const shown = new Set(graduated.map(keyOf));
  // The base holds the fullest curves, fullest first; a coin Graduated already shows is gone from it.
  const graduating = bases.graduating.candidates
    .filter((candidate) => candidate.progressBps != null && !shown.has(keyOf(candidate)));
  // Every curve past the cut leaves New, also one ranked below Graduating's 20 rows.
  for (const candidate of graduating) {
    if ((candidate.progressBps ?? 0) >= APP_HOME_PROGRESS_CUT_BPS) shown.add(keyOf(candidate));
  }
  const fresh = bases.new.candidates.filter((candidate) =>
    candidate.facts.curve_lifecycle === "live" && candidate.progressBps != null
      && candidate.progressBps < APP_HOME_PROGRESS_CUT_BPS && !shown.has(keyOf(candidate)));
  const newPage = pageOf(fresh, "newest", null, APP_HOME_COLUMN_ROWS).page;
  // What New shows under the cut is New's alone, so neither column repeats the other's row.
  const listed = new Set(newPage.map(keyOf));
  return {
    new: newPage,
    graduating: pageOf(graduating.filter((candidate) => !listed.has(keyOf(candidate))), "progress", null, APP_HOME_COLUMN_ROWS).page,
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
 * private, so the role stays as it is. The drafts are optional: if the
 * primary fails, the rows keep their sale and on-chain links.
 */
export async function readAppHomeDetails(
  db: Readonly<{ replica: ReadableDatabase; primary: ReadableDatabase }>,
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
    launchIds.length === 0 ? [] : optionalSource("app_home_launch_drafts", async () => (await db.primary.read<DraftRow>(`
    SELECT published_launch_id AS launch_id, body ->> 'site' AS site, body ->> 'x_handle' AS x_handle, body ->> 'telegram' AS telegram
    FROM social_launch_drafts WHERE published_launch_id = ANY($1::text[])`, [launchIds])).rows, [] as DraftRow[]),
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

/**
 * The app Home for one window from its three bases: each column's coins
 * assembled from its own base (as a Discover page is), their links and
 * latest trades in one more round, and their heat (`heat.ts`, the HOT flame)
 * in one more. The read is as fresh as its oldest base: `clock_ms` and
 * `as_of` are that base's; the flame reads the newest base's clock, since it
 * is a claim about now.
 */
export async function readAppHome(db: Readonly<{ replica: ReadableDatabase; primary: ReadableDatabase }>, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases): Promise<AppHome> {
  const columns = appHomeColumns(bases, window);
  const baseOf: Readonly<Record<AppHomeColumn, HomeDiscoverBase>> = { new: bases.new, graduating: bases.graduating, graduated: bases.all };
  const oldest = APP_HOME_COLUMNS.map((column) => baseOf[column]).reduce((a, b) => (b.bounds.clockMs < a.bounds.clockMs ? b : a));
  const picked = APP_HOME_COLUMNS.flatMap((column) => columns[column]);
  const visible = visibleKinds(context.hiddenKinds);
  const marketCheckpoint = maxCheckpoint(APP_HOME_COLUMNS.map((column) => baseOf[column].bounds));
  // The flame asks what is happening now, so it reads from the newest base's clock, not the page's oldest.
  const heatClockMs = Math.max(...APP_HOME_COLUMNS.map((column) => baseOf[column].bounds.clockMs));
  const [assembled, details, heat] = await Promise.all([
    Promise.all(APP_HOME_COLUMNS.map((column) => {
      const { sides, span, bounds, kinds, dexVolumes, trackedMarkets } = baseOf[column];
      return readStep("app_home", `assemble_${column}`, () => assembleCoins(db.replica, {
        read: "home_discover", candidates: columns[column], sides, span, bounds, kinds, actors: { kind: "everyone" }, scope: "pool", context, dexVolumes, trackedMarkets,
      }), { window });
    })),
    readStep("app_home", "details", () => readAppHomeDetails(db, picked.map(({ facts }) => facts), { kinds: visible, marketCheckpoint }), { window }),
    // The flame is decoration and the board is the product: if the heat read fails, no row is hot and the page still answers.
    readStep("app_home", "heat", () => optionalSource("app_home_heat", () => readAppHomeHeat(db.replica, picked.map(({ facts }) => facts.coin_type), {
      clockMs: heatClockMs, marketCheckpoint, kinds: visible,
    }), NO_HEAT_READ), { window }),
  ]);
  const rows = Object.fromEntries(APP_HOME_COLUMNS.map((column, index) => {
    const byKey = new Map(assembled[index].map((coin) => [coin.presale_id ?? coin.coin_type, coin]));
    return [column, columns[column].flatMap((candidate) => {
      const coin = byKey.get(candidate.facts.presale_id ?? candidate.facts.coin_type);
      return coin ? [appHomeCoinOf(coin, candidate, details.get(coin.coin_type), window, heatOf(heat, coin.coin_type))] : [];
    })];
  })) as Record<AppHomeColumn, AppHomeCoin[]>;
  return { window, clock_ms: oldest.bounds.clockMs, as_of: oldest.asOf, columns: rows };
}

/** The newest market checkpoint the bases read: the latest trade is never older than a column's own. */
const maxCheckpoint = (bounds: readonly HomeBounds[]) => Math.max(...bounds.map((bound) => bound.marketCheckpoint));
