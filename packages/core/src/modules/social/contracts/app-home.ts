import { z } from "zod";

import { POOL_KEY } from "../../launchpad-contract/venues.ts";

import { feedItemDefinitions, socialAsOfSchema } from "./items.ts";
import { homeActivitySchema, homeCoinSchema, homeRecentVolumeSchema, type HomeWire } from "./home-schemas.ts";
import { HOME_DEX_SIDES_PARAM, HOME_DEX_SWAPS_PARAM, HOME_LIVE_METRICS_PARAM, HOME_WINDOW_MS, HOME_WINDOWS, type HomeWindow } from "./home.ts";

/**
 * The app Home (`GET /api/app/home?window=5m|1h|6h|24h`, default `1h`): three
 * columns of Blast coins picked by bonding progress (Jose's ruling,
 * 2026-12-01), at most `APP_HOME_COLUMN_ROWS` each.
 *
 * - `new`: live curves under `APP_HOME_PROGRESS_CUT_BPS`, newest launch first,
 *   taken from Discover's New: only launches of the last 7 days
 *   (`HOME_NEW_SPAN_MS`), and only the newest `HOME_NEW_LIMIT` (100) of them,
 *   so a busy week can leave an older low curve out.
 * - `graduating`: the live curves and curves ready to migrate nearest their
 *   target, fullest first, with no fixed line — Discover's own Graduating
 *   set (`homeClosestCurveSources`). The column means "closest to
 *   graduating", so it fills from whatever curves exist, quiet ones
 *   included; a curve with no trade today still shows. A curve at or over the cut is Graduating's
 *   wherever it ranks and never New's; under the cut a curve New is showing
 *   stays New's and Graduating takes the next fullest instead, so no curve
 *   is listed twice.
 * - `graduated`: coins that graduated on Blast and trade on a DEX, by the
 *   Trending score (`sort=relevant`) for the window.
 *
 * Curves in neither curve column: a curve in its opening round (its price is
 * not public until the round closes), a curve whose graduation target is
 * unknown (no progress), a test-SUI curve, and in Graduating a dust curve
 * (target or market cap under the dust line, as Discover's Graduating).
 * A coin that already graduated is in neither curve column. Graduating reads
 * 40 curves (those past the cut or traded today take places first, then the
 * fullest) and keeps 20 after the dust test and New's claim, shown fullest
 * first, so it ends short of 20 only when fewer than 20 of those 40 are left.
 *
 * No presale not trading yet appears; a coin whose presale finished and
 * migrated is a normal coin in `graduated`. Each row is a Discover
 * `HomeCoin` (with `curve` and the live inputs) plus the row facts below.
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
 * `clock_ms` and `as_of` are those of the oldest of the three reads behind
 * the columns. Each column is built from its own read, so a newer column can
 * hold activity after `clock_ms`; the stamp is not a common cutoff.
 *
 * The 24h Launches read also accepts lane-prefixed predicates (see
 * `app-home-filters.ts`). The server selects from eligible candidates before
 * the response limits, including outside the unfiltered New and Graduating
 * previews, and caches each normalized set of predicates independently.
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
export const APP_HOME_LAUNCHES_WINDOW = "24h" satisfies HomeWindow;
/**
 * The bonding progress (basis points) that moves a live curve out of New and
 * makes it Graduating's alone: 40 %. It is a boundary between the columns, not
 * a floor under Graduating, which lists the fullest curves whatever they read.
 */
export const APP_HOME_PROGRESS_CUT_BPS = 4_000;
export const APP_HOME_COLUMN_ROWS = 20;
export const APP_HOME_COLUMNS = ["new", "graduating", "graduated"] as const;
export type AppHomeColumn = (typeof APP_HOME_COLUMNS)[number];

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

/** A row's window counts: the app Home's windows, which the old Home's `activity` does not take. */
export const appHomeActivitySchema = homeActivitySchema.extend({ window: z.enum(HOME_WINDOWS) });

// Home readers accept added row fields and still validate every field they use.
export const appHomeCoinSchema = z.looseObject(homeCoinSchema.shape).extend({
  activity: appHomeActivitySchema,
  market_cap_usd: z.xor([z.null(), usdSchema]).describe("Market cap now (circulating supply at the settled price), to the cent; null when unknown."),
  volume_usd: usdSchema.describe("Priced trade volume in the window (curve trades for a filling curve, DEX swaps for a graduated coin)."),
  volume_5m: homeRecentVolumeSchema.optional().describe("Covered trading volume from the first whole minute in the last five minutes through the committed market checkpoint."),
  last_trade_ms: z.xor([z.null(), feedItemDefinitions.millis]).describe("The coin's newest visible buy or sell, in the window or before it; null without one, or when none is in the window and the coin's newest 50 trades are all tiny."),
  progress_bps: z.xor([z.null(), z.number().int().min(0).max(10_000)]).describe("Bonding progress; 10000 once ready to migrate or migrated; null for a coin without a curve or with an unknown target."),
  known_deployer: z.boolean(),
  hot: z.boolean().optional().describe("The coin is getting attention right now: `HOT_GATE` passed on its last five minutes (buyers, dollars, trades, pace against its own hour, and trades per buyer). Absent from older servers, and then no row is hot."),
  links: appHomeLinksSchema,
  creator: z.xor([z.null(), appHomeCreatorSchema]).optional().describe("Who launched the coin; null for a coin with no indexed creator (a sale). Absent from older servers."),
  made_for: appHomeMadeForSchema.optional().describe("The X account a coin was launched for, while `creator` is null because that account has not claimed it yet. Absent otherwise and from older servers."),
  pro_traders: z.number().int().min(0).optional().describe("Holders among the public leaderboard's top 1,000 traders in profit, from its daily set. Absent when the set is not loaded yet or on older servers."),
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
}).describe("GET /api/app/home 200 (public, s-maxage=10): the app Home's three columns for one window.");

export type AppHomeLinks = HomeWire<z.infer<typeof appHomeLinksSchema>>;
export type AppHomeCoin = HomeWire<z.infer<typeof appHomeCoinSchema>>;

/**
 * No trade in the last 24 hours: the coin's USD change is then only its quote's USD drift, so no change is
 * shown. Every curve trade is in `last_trade_ms`; a DEX pool's swaps are not, so a DEX coin is quiet only
 * when a 24h read of its trades counted none. Unknown is never quiet.
 */
export function quietForDay(coin: Pick<AppHomeCoin, "last_trade_ms" | "venue" | "activity" | "dex_swaps">, clockMs: number): boolean {
  if (coin.last_trade_ms !== null && coin.last_trade_ms > clockMs - HOME_WINDOW_MS["24h"]) return false;
  // A curve's trade time is its newest non-tiny trade; with none, only a 24h read proves the day was quiet.
  if (coin.venue === "blast_curve") return coin.last_trade_ms !== null || coin.activity.window === "24h";
  return coin.activity.window === "24h" && coin.dex_swaps?.count === 0;
}

/** The coin without the 24h change when {@link quietForDay}. */
export function withoutQuietChange<T extends Pick<AppHomeCoin, "last_trade_ms" | "venue" | "activity" | "dex_swaps" | "change_24h_bps" | "change_24h_from_ms">>(coin: T, clockMs: number): T {
  if (coin.change_24h_bps === null || !quietForDay(coin, clockMs)) return coin;
  const { change_24h_from_ms, ...rest } = coin;
  return { ...(change_24h_from_ms === undefined ? coin : rest), change_24h_bps: null } as T;
}
export type AppHome = HomeWire<z.infer<typeof appHomeSchema>>;
