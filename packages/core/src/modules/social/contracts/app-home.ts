import { z } from "zod";
import { POOL_KEY } from "../../launchpad-contract/venues.ts";
import { feedItemDefinitions, socialAsOfSchema } from "./items.ts";
import {
  poolLiquiditySchema,
  homeActivitySchema,
  homeCoinSchema,
  homeDexSidesSchema,
  homeIntegerSchema,
  homeRecentVolumeSchema,
  homePastLineSchema,
  type HomeWire,
} from "./home-schemas.ts";
import { PROMOTION_SPOTS } from "./promotions.ts";
import { HOME_WINDOWS, type HomeWindow, HOME_DEX_SIDES_PARAM, HOME_DEX_SWAPS_PARAM, HOME_LIVE_METRICS_PARAM, HOME_WINDOW_MS } from "./home.ts";

/**
 * The app Home (`GET /api/app/home?window=5m|1h|6h|24h`, default `1h`): three
 * columns of Blast coins picked by bonding progress (Jose's ruling,
 * 2026-12-01), at most `APP_HOME_COLUMN_ROWS` each, whatever a coin's age.
 *
 * - `new`: open presales first, at most `APP_HOME_NEW_PRESALES` (Jose,
 *   2026-12-24), then every coin under `APP_HOME_BONDING_MIN_BPS`; each part
 *   fullest first, then newest launch (`appHomeNewRows`). The
 *   `APP_HOME_NEWEST_SEATS` newest launches are always among its rows, however
 *   empty.
 * - `graduating` (Bonding): live curves from that line, and curves ready to
 *   migrate, fullest first (`compareBondingProgress`).
 * - `graduated`: coins that graduated on Blast and trade on a DEX, and the
 *   listed meme coins (`listedMeme`), by the Trending score (`sort=relevant`) for the window.
 *
 * Curves in neither curve column: a curve in its opening round (its price is
 * not public until the round closes), a curve whose graduation target is
 * unknown (no progress), a test-SUI curve, and in Bonding a dust curve
 * (target or FDV under the dust line, as Discover's Graduating).
 * Each curve column reads the 40 fullest curves on its side of the line, and
 * New the newest ones too, so Bonding ends short of 20 only when fewer than 20 of its 40 pass the dust test.
 *
 * A presale raising now is a lane row too (Jose, 2026-12-17): open and
 * started, or funded and waiting for its pool; one that ended short of its
 * target is not. Its `progress_bps` is its fill (raised over target, at most
 * 10000), so it sits in `new` under the line and in `graduating` from it;
 * its `sale` carries the raise and `curve` is null. A column keeps
 * `APP_HOME_SALE_SEATS` of its rows for them. An
 * upcoming, pending or cancelled sale is on no lane; a coin whose presale
 * migrated is a normal coin in `graduated`. Each row is a Discover
 * `HomeCoin` (with `curve` and the live inputs) plus the row facts below.
 *
 * On `window=24h` the lanes also take filters (`app-home-filters.ts`, one
 * lane-prefixed parameter each, such as `new_min_holders`). A read with any
 * filter picks from every coin of the lane before the 20-row cut. The rules
 * and the order are the same with and without a filter.
 *
 * `live_metrics=1` adds indexed five-minute volume, holder observations or
 * baselines, and liquidity for a matched DEX pool when available. Missing
 * history, projection coverage or prices never imply a zero measurement.
 * When an observation or baseline is present, `holders` and `holders_as_of_ms`
 * refer to the last count committed by that market checkpoint. This can be
 * older than the ordinary row, or null if the only count is ahead of the cut.
 * Without either field the row retains its ordinary, unaligned holder read.
 * A saturated filtered read returns a retryable 503 with no cached error.
 *
 * `hot` is the HOT flame, and the server alone decides it: a coin is hot when
 * its last five minutes carry enough separate buyers, dollars and trades, at
 * a pace past the coin's own hour (`home/heat.ts`). It is not a rank, so a
 * column can show no flame, one, or every row. The heat read is optional: if
 * it fails, every row answers `false` and the columns are unaffected.
 *
 * A row's `top_holders` is the Discover aggregate as of its read. The live
 * top-10 and dev shares are not on this read: the browser takes them from the
 * indexer's `coin_stats.health` frame (blast-infra 1a).
 *
 * `promoted` holds the coins with a paid place in their column, earliest payer
 * first, whether the column's own rows include them or not (Jose, 2026-12-24).
 * `columns` never seats one: only a client that shows the Boosted mark does,
 * with Trending's own rule (`promotedOrder`), in a column nobody filtered or
 * sorted, until each row's `promoted_until_ms`. A filtered read has none.
 *
 * `clock_ms` and `as_of` are those of the oldest of the reads behind
 * the columns. New and Bonding are built from one, Graduated from another, so a newer column can
 * hold activity after `clock_ms`; the stamp is not a common cutoff.
 *
 * Public and the same for every caller: a 200 is cached
 * (`public, s-maxage=10, stale-while-revalidate=20`). The column order is
 * as of the read; the browser reads again when the tab opens or the window
 * changes. Answers 404 while the web's social surface is off.
 */
export const APP_HOME_ROUTE = "GET /api/app/home";
export const APP_HOME_PATH = "/api/app/home";
export const DEV_HOME_BOARD_MAX_BYTES = 524_288;
export const APP_HOME_DEFAULT_WINDOW: HomeWindow = "1h";
/** The window the Launches board is read for, and the one its live lanes follow (`home-lanes.ts`). */
export const APP_HOME_LAUNCHES_WINDOW = "24h" satisfies HomeWindow;
/** The bonding progress (basis points) that moves a live curve from New to Bonding: 50 %. */
export const APP_HOME_BONDING_MIN_BPS = 5_000;
export const APP_HOME_COLUMN_ROWS = 20;
export const APP_HOME_COLUMNS = ["new", "graduating", "graduated"] as const;
export type AppHomeColumn = (typeof APP_HOME_COLUMNS)[number];

type LanePosition = Readonly<{ coinType: string; progressBps?: number | null; launchedMs: number | null }>;

/** New's order: by fill, then newest launch, then coin type. */
export function compareNewProgress(a: LanePosition, b: LanePosition): number {
  return (b.progressBps ?? -1) - (a.progressBps ?? -1)
    || (b.launchedMs ?? -1) - (a.launchedMs ?? -1)
    || (a.coinType < b.coinType ? -1 : a.coinType > b.coinType ? 1 : 0);
}

/** Bonding's order: by fill, then coin type. */
export function compareBondingProgress(a: Omit<LanePosition, "launchedMs">, b: Omit<LanePosition, "launchedMs">): number {
  return (b.progressBps ?? -1) - (a.progressBps ?? -1)
    || (a.coinType < b.coinType ? -1 : a.coinType > b.coinType ? 1 : 0);
}

/** Seats New and Bonding keep for presales: only Home lists them, and one that nobody has backed yet ranks last. */
export const APP_HOME_SALE_SEATS = 5;

/** Seats New keeps for its newest launches: a coin just launched is empty, and a list called New that leaves it out is not new. */
export const APP_HOME_NEWEST_SEATS = 5;

/** The rows a ranked lane shows: its first ones, always with its best `APP_HOME_SALE_SEATS` presales, and the rows to `keep`, among them. */
export function appHomeLaneRows<Row>(ranked: readonly Row[], isSale: (row: Row) => boolean, keep: readonly Row[] = []): Row[] {
  const seated = [...ranked.filter(isSale).slice(0, APP_HOME_SALE_SEATS), ...keep];
  const shown = new Set([...new Set([...seated, ...ranked])].slice(0, APP_HOME_COLUMN_ROWS));
  return ranked.filter((row) => shown.has(row));
}

/** The open presales that stand first in New: a fresh one is the emptiest coin of the lane, and only Home lists it. */
export const APP_HOME_NEW_PRESALES = 3;

/**
 * New's rows from its ranked ones (`compareNewProgress`): its fullest open presales first, then every other row in its
 * order, the newest launches (`launchedMs`, null for a sale) always among them.
 */
export function appHomeNewRows<Row>(ranked: readonly Row[], isOpenSale: (row: Row) => boolean, launchedMs: (row: Row) => number | null): Row[] {
  const first = ranked.filter(isOpenSale).slice(0, APP_HOME_NEW_PRESALES);
  const newest = ranked.filter((row) => !isOpenSale(row) && launchedMs(row) !== null).toSorted((a, b) => launchedMs(b)! - launchedMs(a)!).slice(0, APP_HOME_NEWEST_SEATS);
  return appHomeLaneRows([...new Set([...first, ...ranked])], isOpenSale, newest);
}

/** The column a row belongs to, by its own read. */
export function appHomeColumnOf({ curve, lifecycle, progress_bps }: Pick<AppHomeCoin, "curve" | "lifecycle" | "progress_bps">): AppHomeColumn {
  const stage = curve?.lifecycle ?? lifecycle;
  if (stage === "migrated") return "graduated";
  return stage === "migration_ready" || (progress_bps ?? 0) >= APP_HOME_BONDING_MIN_BPS ? "graduating" : "new";
}

/** The app Home path for a window; the default window is left out so equal views share one URL. */
export function appHomePath(window: HomeWindow = APP_HOME_DEFAULT_WINDOW, { dexSwaps = true, dexSides = false, liveMetrics = false } = {}): string {
  const params = new URLSearchParams();
  if (window !== APP_HOME_DEFAULT_WINDOW) params.set("window", window);
  if (dexSwaps) params.set(HOME_DEX_SWAPS_PARAM, "1");
  if (dexSwaps && dexSides) params.set(HOME_DEX_SIDES_PARAM, "1");
  if (liveMetrics) params.set(HOME_LIVE_METRICS_PARAM, "1");
  return params.size === 0 ? APP_HOME_PATH : `${APP_HOME_PATH}?${params}`;
}

/** Newest shape first, with older API request shapes for a rolling deploy. */
export function appHomeReadPaths(window: HomeWindow) {
  return {
    preferred: appHomePath(window, { dexSides: true, liveMetrics: true }),
    fallbacks: [
      appHomePath(window, { liveMetrics: true }),
      appHomePath(window),
    ],
    legacy: appHomePath(window, { dexSwaps: false }),
  };
}

/** Only this public, unfiltered board is produced by the live lane publisher. */
export function isLiveLaunchesBoard(url: URL): boolean {
  const params = url.searchParams;
  return url.pathname === APP_HOME_PATH && params.size === 4 &&
    params.get("window") === APP_HOME_LAUNCHES_WINDOW &&
    params.get(HOME_DEX_SWAPS_PARAM) === "1" &&
    params.get(HOME_DEX_SIDES_PARAM) === "1" &&
    params.get(HOME_LIVE_METRICS_PARAM) === "1";
}

const usdSchema = z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/);
/** A link the response carries: `https://` and at most 2,040 more characters. */
export const httpsUrlSchema = z.string().regex(new RegExp("^https://\\S{1,2040}$", "u"));

export const appHomeLinksSchema = z.strictObject({
  x: z.xor([z.null(), httpsUrlSchema]),
  telegram: z.xor([z.null(), httpsUrlSchema]),
  website: z.xor([z.null(), httpsUrlSchema]),
}).describe("The project's links as its creator published them (launch draft or sale metadata), else from its on-chain description; null when none.");

/**
 * Who launched the coin: the curve's creator wallet, and the Blast member it
 * belongs to when that member shares publicly. `x_followers` is the linked X
 * account's follower count, refreshed at most daily; null until read or with
 * no X. `launches` and `graduated` count the wallet's other Blast launches.
 */
export const appHomeCreatorSchema = z.looseObject({
  address: z.string().regex(/^0x[0-9a-f]{64}$/),
  callsign: z.xor([z.null(), z.string().min(1).max(40)]),
  x_handle: z.xor([z.null(), z.string().regex(/^[A-Za-z0-9_]{1,15}$/)]),
  avatar_url: z.xor([z.null(), httpsUrlSchema]),
  x_followers: z.xor([z.null(), z.number().int().min(0)]),
  launches: z.number().int().min(0),
  graduated: z.number().int().min(0),
});
export type AppHomeCreator = z.infer<typeof appHomeCreatorSchema>;

/**
 * The X account a coin was launched for, before that account claims it (no
 * creator wallet yet). `launches` and `graduated` count the account's earlier
 * Blast launches; `x_followers` is null until read.
 */
export const appHomeMadeForSchema = z.looseObject({
  x_handle: z.string().regex(/^[A-Za-z0-9_]{1,15}$/),
  x_followers: z.xor([z.null(), z.number().int().min(0)]),
  launches: z.number().int().min(0),
  graduated: z.number().int().min(0),
});
export type AppHomeMadeFor = z.infer<typeof appHomeMadeForSchema>;

/** A row's window counts, over any of Trending's windows (`HOME_TRENDING_WINDOWS`); the lanes send the app Home's. */
export const appHomeActivitySchema = homeActivitySchema;

// Home readers accept added row fields and still validate every field they use.
export const appHomeCoinSchema = z.looseObject(homeCoinSchema.shape).extend({
  pool_liquidity: poolLiquiditySchema,
  holder_observation: z.strictObject({
    holders: homeIntegerSchema.nonnegative().nullable(),
    market_checkpoint: homeIntegerSchema.nonnegative(),
    as_of_ms: feedItemDefinitions.millis,
  }).optional().describe("The indexed holder count at this market checkpoint before a five-minute comparison is available. Null means no holder snapshot."),
  holder_baseline_5m: z.strictObject({
    holders: homeIntegerSchema.min(0),
    holders_at_start: homeIntegerSchema.min(0),
    market_checkpoint: homeIntegerSchema.min(0),
    as_of_ms: feedItemDefinitions.millis,
    valid_until_ms: feedItemDefinitions.millis,
  }).optional().describe("Indexed holder count and its five-minute baseline. A newer dated holder count can reuse the starting count strictly before valid_until_ms. App Home returns it with live_metrics=1 where indexed history covers the window."),
  volume_5m: homeRecentVolumeSchema.optional().describe("Trading volume from the first whole minute in the last five minutes through the committed market checkpoint. Check usd_complete before treating a partial sum as a total."),
  activity: appHomeActivitySchema,
  curve_trades: homeDexSidesSchema.optional().describe("Buys and sells in the activity window of a coin still on its Blast curve, tiny ones included, as its live feed counts them. Returned with dex_swaps=1&dex_sides=1. Absent without a trade on record in the window, for any other coin (dex_swaps has its split) and from older servers."),
  market_cap_usd: z.xor([z.null(), usdSchema]).describe("Market cap now (circulating supply at the settled price), to the cent; null when unknown."),
  volume_usd: usdSchema.describe("Priced trade volume in the window (curve trades for a filling curve, DEX swaps for a graduated coin)."),
  last_trade_ms: z.xor([z.null(), feedItemDefinitions.millis]).describe("The coin's newest visible buy or sell, in the window or before it; null without one, or when none is in the window and the coin's newest 50 trades are all tiny."),
  last_trade: z.strictObject({
    side: z.xor([z.null(), z.enum(["buy", "sell"])]),
    usd: z.xor([z.null(), usdSchema]),
    at_ms: feedItemDefinitions.millis,
  }).optional().describe("The coin's newest trade of a cent or more, whenever it was, from the one source that has them all: its curve, or once graduated its own DEX pools. Which side, its dollars (every part of it in one transaction) and its time. side is null for a swap indexed without one, usd when a part has no price. Absent when it isn't certain, and from older servers."),
  progress_bps: z.xor([z.null(), z.number().int().min(0).max(10_000)]).describe("Bonding progress; 10000 once ready to migrate or migrated; a raising presale's fill (raised over target, capped at 10000); null for any other coin without a curve or with an unknown target."),
  known_deployer: z.boolean(),
  allowlisted: z.boolean().optional().describe("A presale: whether it has an allowlist, whose wallets alone can join, or join before anyone else. Absent for any other coin and from older servers."),
  hot: z.boolean().optional().describe("The coin is getting attention right now: `HOT_GATE` passed on its last five minutes (buyers, dollars, trades, pace against its own hour, and trades per buyer). Absent from older servers, and then no row is hot."),
  links: appHomeLinksSchema,
  creator: z.xor([z.null(), appHomeCreatorSchema]).optional().describe("Who launched the coin; null for a coin with no indexed creator (a sale). Absent from older servers."),
  made_for: appHomeMadeForSchema.optional().describe("The X account a coin was launched for, while `creator` is null because that account has not claimed it yet. Absent otherwise and from older servers."),
  pro_traders: z.number().int().min(0).optional().describe("Holders among the public leaderboard's top 1,000 traders in profit, from its daily set. Absent when the set is not loaded yet or on older servers."),
  past_line: homePastLineSchema.optional(),
  pool_key: z.xor([z.null(), z.string().regex(POOL_KEY)]).optional().describe("The market pool whose stream carries the coin's live `coin_stats`: the curve while it fills, then its DEX pool; null when unknown. Absent from older servers."),
});

export const appHomeSchema = z.strictObject({
  window: z.enum(HOME_WINDOWS),
  clock_ms: feedItemDefinitions.millis,
  as_of: socialAsOfSchema,
  columns: z.strictObject({
    new: z.array(appHomeCoinSchema).max(APP_HOME_COLUMN_ROWS),
    graduating: z.array(appHomeCoinSchema).max(APP_HOME_COLUMN_ROWS),
    graduated: z.array(appHomeCoinSchema).max(APP_HOME_COLUMN_ROWS),
  }),
  promoted: z.array(appHomeCoinSchema).max(PROMOTION_SPOTS.length).optional().describe("The coins with a paid place in their column, earliest payer first, each with promoted_until_ms. columns never seats them, and may leave them out. Absent without one, on a filtered read and from older servers."),
}).describe("GET /api/app/home 200 (public, s-maxage=10): the app Home's three columns for one window.");

export type AppHomeLinks = HomeWire<z.infer<typeof appHomeLinksSchema>>;
export type AppHomePastLine = HomeWire<z.infer<typeof homePastLineSchema>>;
export type AppHomeCoin = HomeWire<z.infer<typeof appHomeCoinSchema>>;

/**
 * No trade in the last 24 hours: the coin's USD change is then only its quote's USD drift, so it is shown but
 * ranks nothing. Every curve trade is in `last_trade_ms`; a DEX pool's swaps are not, so a DEX coin is quiet only
 * when a 24h read of its trades counted none, or when the minute of its last trade (`past_line`) is over a day old
 * and the read counted no swap in another pool, which tells it in any window. Unknown is never quiet.
 */
export function quietForDay(coin: Pick<AppHomeCoin, "last_trade_ms" | "venue" | "activity" | "dex_swaps" | "past_line">, clockMs: number): boolean {
  const dayAgo = clockMs - HOME_WINDOW_MS["24h"];
  if (coin.last_trade_ms !== null && coin.last_trade_ms > dayAgo) return false;
  const lastMinuteMs = coin.dex_swaps?.count ? undefined : coin.past_line?.to_ms;
  if (lastMinuteMs !== undefined && lastMinuteMs + 60_000 <= dayAgo) return true;
  // A curve's trade time is its newest non-tiny trade; with none, only a 24h read without a trader proves the day was quiet.
  if (coin.venue === "blast_curve") {
    return coin.last_trade_ms !== null || (coin.activity.window === "24h" && coin.activity.buyers + coin.activity.sellers === 0);
  }
  return coin.activity.window === "24h" && coin.dex_swaps?.count === 0;
}
export type AppHome = HomeWire<z.infer<typeof appHomeSchema>>;
