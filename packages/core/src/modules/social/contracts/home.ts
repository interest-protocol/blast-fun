import type {
  HomeWire,
  homeAmountSchema,
  homeSideSchema,
  homeEventSchema,
  homeParticipantSchema,
  homeActivitySchema,
  homeCoinSchema,
  homeCoinsPageSchema,
  homeCoinsByIdsSchema,
  homeThreadPageSchema,
  homeDiscussionPageSchema,
  homeFollowingRequestSchema,
  homeTapeEventSchema,
  homeHolderSchema,
  homeTraderCoinSchema,
  homeTraderSchema,
  homeTradersPageSchema,
  homeFollowingResponseSchema,
  homeActivityStreamEventSchema,
  homeActivityStreamPageSchema,
} from "./home-schemas.ts";
import { z } from "zod";

import type { FeedItemActor } from "@blast/core/modules/social/contracts/items.ts";

/**
 * The coin-centred Home: one item per canonical coin (a Blast sale's coin or
 * a standalone Cetus/Bluefin vault coin, keyed by its presale or coin type), its market facts, and the
 * confirmed activity beneath it grouped by participant. Public reads on
 * the replica through `chain_read_v1` views, and one viewer read on the
 * primary for the Following source.
 *
 * - `GET /api/social/home?window=&sort=&stage=&page=&limit=&min_participants=&age=&tradable=&known_deployer=`:
 *   Discover, one page of coins (`page` is 1-based over the ranked list;
 *   `limit` rows per page; the answer carries `page`, `pages` and `total`;
 *   `cursor=` still names a keyset page for older readers). JSON Schema
 *   `schemas/home-coins-page.schema.json`. Opt-in row figures: `dex_swaps=1`,
 *   `dex_sides=1`, `dex_hour=1`, `recent_volume=1` (`HOME_RECENT_VOLUME_PARAM`:
 *   `volume_5m`), `trader_stats=1` and, with it, `top25=1`
 *   (`HOME_TOP25_PARAM`: `trader_stats.top25_bps`) and `launcher=1`
 *   (`HOME_LAUNCHER_PARAM`: `trader_stats.launcher`), `past_line=1`
 *   (`HOME_PAST_LINE_PARAM`: a quiet coin's last trades), and on 5m and 6h
 *   `window_open=1` (`HOME_WINDOW_OPEN_PARAM`: `live_inputs.open_window_usd`).
 * - `GET /api/social/home/coins?presale=…&window=`: the same items for up to
 *   `HOME_COINS_MAX_IDS` sales (the Watchlist), in the order asked, with the
 *   ids the web does not show listed under `missing`. A `presale` value may
 *   also be a bonding-curve coin's type (a saved curve coin). `holder_limit` defaults to 10;
 *   a single sale can request up to 100. `pool_volumes` excludes commits and claims.
 *   It takes Discover's opt-in row figures, `trader_stats=1`, `top25=1` and `launcher=1` included.
 * - `GET /api/social/home/activity?presale=|coin=&window=&cursor=`: the thread under
 *   one presale (`presale`) or curve coin (`coin`, its type): participants grouped by identity, each with its
 *   totals per direction and its newest underlying events. `min_trade_usd=1` leaves trades
 *   proven under a dollar out of the participants and their events, never the totals; an
 *   unpriced trade stays. A cursor pages only the floor it came from. Schema `schemas/home-thread-page.schema.json`.
 * - `GET /api/social/home/activity-stream?window=&cursor=&limit=`: public
 *   indexed buys, sells and commitments across shown canonical assets, with
 *   frozen keyset bounds. `market_caps=1` adds the market cap recorded with each trade.
 *   Schema `schemas/home-activity-stream-page.schema.json`.
 * - `GET /api/social/home/discussion?presale=&cursor=&limit=`: the sale's
 *   posts that carry an authored why, newest first, as feed items. Schema
 *   `schemas/home-discussion-page.schema.json`.
 * - `POST /api/social/me/home/following`: the signed-in viewer's Following
 *   source (`mode: "coins"`), the followed participation of coins on screen
 *   (`"preview"`), or the followed-only thread of one coin (`"thread"`).
 *   Account required, `private, no-store`, read on the primary. Schemas
 *   `schemas/home-following-request.schema.json` and
 *   `schemas/home-following-response.schema.json`.
 *
 * Every public answer is the same for every caller (a token changes nothing)
 * and a 200 is publicly cached (`public, s-maxage=10, stale-while-revalidate=20`).
 * Every read is bounded by the watermark: trades up to the market pipeline's
 * committed checkpoint, presale kinds up to the presale pipeline's, and
 * nothing after the chain clock (`clock_ms`, the earlier of the pipelines'
 * committed time and the server's clock). Without a readable watermark a
 * read is `503 service_unavailable`.
 *
 * **Coverage.** Activity is `chain_read_v1.activity`: a sale's commits and
 * claims, and its coin's trades on every venue and route (blast-infra reads a
 * sale coin's trades from each transaction's balance changes, not from one
 * pool's events). A standalone vault coin's trades are its registered pool's
 * only, so its `rank.why` says "in its pool". A transaction that leaves the
 * sender's balance of the coin unchanged is no trade.
 *
 * **Identity.** A participant is one account when the naming rule
 * (`read-model/naming.ts`) names the wallet at the event's time — a public,
 * sharing account that linked the wallet before the event — and otherwise the
 * wallet itself. Two wallets of one named account are one participant; two
 * unlinked wallets are two participants, and nothing claims they are two
 * people. A private account's wallets stay wallets.
 *
 * **Amounts.** Atoms as decimal strings, exact; one `HomeAmount` per quote
 * asset, never summed across assets; USD only as the indexer priced each row
 * (`usd_complete` says whether every row was priced). A missing price is
 * null, never 0.
 */

export const SOCIAL_HOME_ROUTE = "GET /api/social/home";
export const SOCIAL_HOME_PATH = "/api/social/home";
export const SOCIAL_HOME_COINS_ROUTE = "GET /api/social/home/coins";
export const SOCIAL_HOME_COINS_PATH = "/api/social/home/coins";
export const SOCIAL_HOME_ACTIVITY_ROUTE = "GET /api/social/home/activity";
export const SOCIAL_HOME_ACTIVITY_PATH = "/api/social/home/activity";
export const SOCIAL_HOME_DISCUSSION_ROUTE = "GET /api/social/home/discussion";
export const SOCIAL_HOME_DISCUSSION_PATH = "/api/social/home/discussion";
export const SOCIAL_HOME_FOLLOWING_ROUTE = "POST /api/social/me/home/following";
export const SOCIAL_HOME_FOLLOWING_PATH = "/api/social/me/home/following";

export const HOME_MOBILE_MARKET_PARAM = "mobile_market";
export const HOME_ROLLING_CHANGE_PARAM = "rolling_change";
export const HOME_DEX_VOLUME_PARAM = "dex_volume";
/** Opts Discover and the app Home into `HomeCoin.dex_swaps`: physical Cetus and Bluefin swap counts. */
export const HOME_DEX_SWAPS_PARAM = "dex_swaps";
/** With `HOME_DEX_SWAPS_PARAM`, also carry the verified buy/sell split (`HomeCoin.dex_swaps.sides`). */
export const HOME_DEX_SIDES_PARAM = "dex_sides";
/**
 * With `dex_swaps=1` on a 24h read, opts into `HomeCoin.dex_swaps_1h`. A tab loaded before the field
 * shipped rejects a field it does not know, so only a client that sends this receives it.
 */
export const HOME_DEX_HOUR_PARAM = "dex_hour";
export const HOME_LIVE_METRICS_PARAM = "live_metrics";
/**
 * Opts a Discover or by-ids read into `HomeCoin.volume_5m`, the last five minutes' volume. A tab loaded before the
 * field shipped rejects a field it does not know, so only a client that sends this receives it.
 */
export const HOME_RECENT_VOLUME_PARAM = "recent_volume";
/**
 * Opts a Discover read into `HomeCoin.trader_stats`. A tab loaded before the field shipped rejects
 * a field it does not know, so only a client that sends this receives it.
 */
export const HOME_TRADER_STATS_PARAM = "trader_stats";
/**
 * With `HOME_TRADER_STATS_PARAM`, also carry `HomeCoin.trader_stats.top25_bps`, the 25 largest wallets' share. A
 * tab loaded before the field shipped parses the stats strictly and rejects a field it does not know, so only a
 * client that sends this receives it. Any value but `1` is `invalid_parameter`.
 */
export const HOME_TOP25_PARAM = "top25";
/**
 * With `HOME_TRADER_STATS_PARAM`, also carry `HomeCoin.trader_stats.launcher`: the figures of the wallet that
 * launched the coin, when that is no longer its Dev. Opt-in and refused like `HOME_TOP25_PARAM`.
 */
export const HOME_LAUNCHER_PARAM = "launcher";
/**
 * On a 5m or 6h read with `live_inputs=1`, opts into `live_inputs.open_window_usd`, the price that window opened at, so
 * the browser can say how far each live price has moved in it. Clients parse `live_inputs` strictly, so only one that
 * sends this receives the field.
 */
export const HOME_WINDOW_OPEN_PARAM = "window_open";
/**
 * Opts into `HomeCoin.curve` and `HomeCoin.graduated_ms`. A tab loaded
 * before the fields shipped rejects a field it does not know, so only a
 * client that sends this receives them.
 */
export const HOME_CURVE_PARAM = "curve";
/**
 * Opts Trending (`sort=relevant`) into presales that are not trading yet:
 * upcoming, live, and ended within the window, each carrying
 * `HomeCoin.sale.savers`; and into live bonding curves with at least one
 * trade in the window, ranked on the same score. Home sends it; other sorts
 * ignore it.
 */
export const HOME_PRESALES_PARAM = "presales";
/**
 * Seats the coins that paid for a spot (`contracts/promotions.ts`) in Trending
 * at 2 to 5, each with `HomeCoin.promoted_until_ms`. A client sends it only if
 * it shows the Boosted mark, so no screen lists a paid coin without saying so.
 * Only `sort=trending` over every stage with no filter takes it, together with
 * `HOME_PRESALES_PARAM` and a page of at least five rows.
 */
export const HOME_PROMOTED_PARAM = "promoted";

/**
 * Opts a Discover or by-ids read into `HomeCoin.past_line`, the last trades of a coin nobody traded for a day. A tab
 * loaded before the field shipped rejects a field it does not know, so only a client that sends this receives it.
 */
export const HOME_PAST_LINE_PARAM = "past_line";
/**
 * With `HOME_LIVE_METRICS_PARAM` and `HOME_MOBILE_MARKET_PARAM`, opts a Discover or by-ids read into
 * `HomeCoin.curve_liquidity`. A tab loaded before the field shipped rejects a field it does not know, so only a client
 * that sends this receives it.
 */
export const HOME_CURVE_LIQUIDITY_PARAM = "curve_liquidity";

/** Keep the original response shape for clients that did not request mobile market figures. */
export function withHomeMobileMarket(path: string, liveInputs = false): string {
  return `${path}${path.includes("?") ? "&" : "?"}${HOME_MOBILE_MARKET_PARAM}=1${liveInputs ? "&live_inputs=1" : ""}`;
}

/** Home requests market fields and labeled shorter comparisons on its existing reads. */
export function withHomeMarketDetails(path: string): string {
  return `${withHomeMobileMarket(path, true)}&${HOME_DEX_VOLUME_PARAM}=1&${HOME_ROLLING_CHANGE_PARAM}=1&${HOME_CURVE_PARAM}=1`;
}

export const HOME_RECENT_BUYS_PARAM = "recent_buys";
/**
 * The opt-in value that adds each buy's dollar value. `1` keeps answering
 * without it: a tab opened before dollars shipped rejects a field it does not
 * know. Drop `1` once no such tab can still be open.
 */
export const HOME_RECENT_BUYS_WITH_USD = "2";
export const HOME_RECENT_BUY_MS = 30_000;
/** A priced buy under this many dollars is too small to show on Home. */
export const HOME_RECENT_BUY_MIN_USD = "0.1";

/** Opt into a Trending row's figures: physical swap counts with their sides, the hour, live metrics, trader stats and a quiet coin's last trades. */
export function withHomeRowDetails(path: string): string {
  return `${withHomeMarketDetails(path)}&${HOME_DEX_SWAPS_PARAM}=1&${HOME_DEX_SIDES_PARAM}=1&${HOME_DEX_HOUR_PARAM}=1&${HOME_LIVE_METRICS_PARAM}=1&${HOME_TRADER_STATS_PARAM}=1&${HOME_PAST_LINE_PARAM}=1&${HOME_CURVE_LIQUIDITY_PARAM}=1`;
}

/**
 * Opt into a Trending row's figures, confirmed buy details and the last five minutes' volume on the Discover read. Only
 * the list asks for that volume: a server process reads it for one page at a time, so coin pages would queue behind it.
 */
export function withHomeDiscoverDetails(path: string): string {
  return `${withHomeRowDetails(path)}&${HOME_RECENT_BUYS_PARAM}=${HOME_RECENT_BUYS_WITH_USD}&${HOME_RECENT_VOLUME_PARAM}=1`;
}

/**
 * The activity window every count, total and preview is scoped to. Only the
 * app Home (`APP_HOME_PATH`) accepts `5m` and `6h`; the `/api/social/home`
 * coins read accepts `HOME_TRENDING_WINDOWS` (Trending's tab), and every other
 * read `HOME_V1_WINDOWS` only.
 */
export const HOME_WINDOWS = ["5m", "1h", "6h", "24h"] as const;
export type HomeWindow = (typeof HOME_WINDOWS)[number];
/**
 * Trending's windows (Jose, 2026-12-08: 1m, 5m, 1h, 6h and 24h). `1m` is Trending's alone: the app
 * Home's lanes and every other read keep `HOME_WINDOWS`.
 */
export const HOME_TRENDING_WINDOWS = ["1m", ...HOME_WINDOWS] as const;
export type HomeTrendingWindow = (typeof HOME_TRENDING_WINDOWS)[number];
export const HOME_WINDOW_MS: Readonly<Record<HomeTrendingWindow, number>> =
  Object.freeze({ "1m": 60_000, "5m": 300_000, "1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000 });
/** blast-infra's `1m` window is six 10 s slices (`slices`); a slice counts while `slice_ms + 60000` is after the clock. */
const SLICE_MS = 10_000;
/**
 * Where a DEX count or sum over `window` ending at `toMs` starts, as blast-infra's windows count, so a
 * `coin_stats` frame's volumes, the Home read's `dex_volume` and `dex_swaps`, and the rank's DEX
 * metrics all cover the same trades. Every window but `1m` starts at the first whole minute at or
 * after `window` before `toMs` (`Minutes::since`: a minute counts through `minute_ms + window`);
 * `1m` starts at the first 10 s slice still in it (`slice_ms + 60000 > toMs`). A reader judging what
 * such a count proves must start it here, not at `toMs - window`.
 */
export function volumeWindowStartMs(toMs: number, window: HomeTrendingWindow): number {
  if (window === "1m") return (Math.floor((toMs - HOME_WINDOW_MS["1m"]) / SLICE_MS) + 1) * SLICE_MS;
  return Math.ceil((toMs - HOME_WINDOW_MS[window]) / 60_000) * 60_000;
}
/** The windows the social Home reads accept. */
export const HOME_V1_WINDOWS = ["1h", "24h"] as const satisfies readonly HomeWindow[];
export type HomeV1Window = (typeof HOME_V1_WINDOWS)[number];
export const HOME_DEFAULT_WINDOW: HomeV1Window = "24h";

/** A social Home read's `window` (`HOME_V1_WINDOWS`). */
export const homeV1WindowSchema = z.enum(HOME_V1_WINDOWS);

export function isHomeV1Window(value: unknown): value is HomeV1Window {
  return homeV1WindowSchema.safeParse(value).success;
}

/** The app Home's `window` (`HOME_WINDOWS`). */
export function isHomeWindow(value: unknown): value is HomeWindow {
  return (HOME_WINDOWS as readonly unknown[]).includes(value);
}

/** Trending's `window` (`HOME_TRENDING_WINDOWS`). */
export function isHomeTrendingWindow(value: unknown): value is HomeTrendingWindow {
  return (HOME_TRENDING_WINDOWS as readonly unknown[]).includes(value);
}

/**
 * Discover's orders. `relevant` is the documented rule-based score
 * (`home/rank.ts`), shown as Trending; `trending` is the most dollars moved in
 * the window (shown as Vol 24h); `newest` is the latest launch; `held` is the
 * most holders now (`HomeCoin.holders`, blast-infra's count; a coin without
 * one comes last). In `relevant` and `trending`, coins with no trades in the
 * window follow the active ones, by FDV, then holders.
 *
 * - `progress`: live bonding curves by graduation progress
 *   (`HomeCoin.curve.progress_bps`, a percent, so SUI and USDC curves compare
 *   fairly), highest first; every other coin after them by market cap. Only
 *   `stage=almost` (and Trending with `HOME_PRESALES_PARAM`) lists curves
 *   still filling.
 * - `market_cap`: market cap now, highest first. A curve coin's comes from
 *   its live supply, a sale's from its supply less the tokens still in
 *   vesting, a catalog coin's from the tracked pool's supply. A coin whose
 *   market cap is unknown comes last: never dropped, never guessed.
 * - `last_trade`: the newest buy or sell in the window first (trades only,
 *   not commitments or claims); coins without a trade in the window follow,
 *   newest launch first.
 *
 * A Blast coin whose raise, curve target or market cap is under $1,000
 * (`HOME_DUST_USD`) is left out of every order and every stage but `new`; a
 * coin still on its curve is held to its FDV instead of its market cap, and a
 * graduated coin's market cap line is $500.
 */
export const HOME_SORTS = ["relevant", "trending", "newest", "held", "progress", "market_cap", "last_trade"] as const;
export type HomeSort = (typeof HOME_SORTS)[number];

/** Home's Trending orders: `trending` (the window's volume) and the legacy `relevant` score. Only these take presales. */
export const isTrendingSort = (sort: HomeSort) => sort === "trending" || sort === "relevant";
export const HOME_DEFAULT_SORT: HomeSort = "relevant";

export const homeSortSchema = z.enum(HOME_SORTS);

export function isHomeSort(value: unknown): value is HomeSort {
  return homeSortSchema.safeParse(value).success;
}

/**
 * Which coins Discover lists. `all`: every coin except bonding curves still
 * filling, which list only on `almost` and, once traded in the window, on
 * Trending with `HOME_PRESALES_PARAM`. `almost` (Graduating: the curves closest to graduating):
 * live bonding curves with a known progress, however far along, and curves
 * ready to migrate; those traded in the last 24 hours first.
 * `graduated`: coins that graduated on Blast and trade on a DEX (curves and
 * sales that migrated), and the listed meme coins, wherever they launched
 * (`listedMeme`; Jose, 2026-12-26). Other catalog coins, such as SUI or WAL,
 * list on Trending only (Jose, 2026-11-28); a sale or a curve still filling is left out.
 * `new`: coins launched in the last `HOME_NEW_SPAN_MS` (14 days), newest
 * first, at most `HOME_NEW_LIMIT`: live bonding curves by their curve's
 * creation, curve coins that migrated by the same time, sales by their
 * migration. A live curve under the dust line is still listed (a fresh curve
 * is small by nature). A sale or a graduated coin under it is not.
 * `age` can narrow the two-week default to `1h`, `24h` or `7d`.
 */
export const HOME_STAGES = ["all", "new", "almost", "graduated"] as const;
export type HomeStage = (typeof HOME_STAGES)[number];

export const homeStageSchema = z.enum(HOME_STAGES);

export function isHomeStage(value: unknown): value is HomeStage {
  return homeStageSchema.safeParse(value).success;
}

/** The launch-age filter: coins that started trading within the period, or every coin. */
export const HOME_AGES = ["1h", "24h", "7d", "14d", "30d", "all"] as const;
export type HomeAge = (typeof HOME_AGES)[number];
/** The ages the Launched filter offers outside New. */
export const HOME_LAUNCHED_AGES = ["24h", "7d", "30d", "all"] as const satisfies readonly HomeAge[];
/** New's ages (`stage=new`), its one control; the last is the span its read covers. */
export const HOME_NEW_AGES = ["1h", "24h", "7d", "14d"] as const satisfies readonly HomeAge[];
export type HomeNewAge = (typeof HOME_NEW_AGES)[number];
export const HOME_NEW_DEFAULT_AGE = "14d" satisfies HomeNewAge;
export const isHomeNewAge = (value: unknown): value is HomeNewAge => (HOME_NEW_AGES as readonly unknown[]).includes(value);
/**
 * The most coins New holds: the newest launches in its span. Measured on
 * mainnet on 2026-11-28: 14 curves launched in 24 h, 661 in 7 days (402 of
 * them on one day), so a day fits with room and a week keeps its newest.
 */
export const HOME_NEW_LIMIT = 100;
/** The same launch cutoff applies to Discover and App Home. */
export const HOME_NEW_SPAN_MS = 14 * 86_400_000;
export const HOME_AGE_MS: Readonly<Record<HomeAge, number | null>> =
  Object.freeze({
    "1h": 3_600_000,
    "24h": 86_400_000,
    "7d": 7 * 86_400_000,
    "14d": HOME_NEW_SPAN_MS,
    "30d": 30 * 86_400_000,
    all: null,
  });

export const homeAgeSchema = z.enum(HOME_AGES);

export function isHomeAge(value: unknown): value is HomeAge {
  return homeAgeSchema.safeParse(value).success;
}

/** The sources of Home. Each chooses what qualifies; the sort orders; the window scopes the counts. */
export const HOME_SOURCES = ["discover", "following", "watchlist"] as const;
export type HomeSource = (typeof HOME_SOURCES)[number];

export const homeSourceSchema = z.enum(HOME_SOURCES);

export function isHomeSource(value: unknown): value is HomeSource {
  return homeSourceSchema.safeParse(value).success;
}

/** Page sizes: coins per page (the reader picks 5, 10, 20, 50 or any count up to the max), and participants per thread page. */
export const HOME_PAGE_DEFAULT = 10;
export const HOME_PAGE_MAX = 50;
export const HOME_ROWS_CHOICES = [5, 10, 20] as const;
/** The furthest page a reader may ask for (`invalid_parameter` beyond it). */
export const HOME_PAGE_LAST = 9_999;
export const HOME_THREAD_PAGE = 20;
/** The most sales one `GET /api/social/home/coins` or one Following preview names. */
export const HOME_COINS_MAX_IDS = 50;
/** Preview rows a coin carries (the card shows two; the third lets a seller stay visible). */
export const HOME_PREVIEW_ROWS = 3;
/** The points a card's 24 h sparkline reads (`price_history`, thinned evenly). */
export const HOME_SPARK_POINTS = 48;
/** Underlying events a thread participant carries inline; `events_more` says there are more in the window. */
export const HOME_PARTICIPANT_EVENTS = 10;
/** The most participants the Following source reads per coin before paging (bounded by the follow limit). */
export const HOME_MIN_PARTICIPANTS_MAX = 10_000;

/** The activity kinds a thread groups. Claims and commits stay their own directions, never buys. */
export const HOME_KINDS = [
  "trade_buy",
  "trade_sell",
  "presale_commit",
  "presale_claim",
] as const;
export type HomeKind = (typeof HOME_KINDS)[number];

/** A Discover cursor: `<score>:<latest_ms>:<coin_type>` as `encodeHomeCursor` writes it. */
export const HOME_CURSOR_MAX_LENGTH = 400;

/** One asset's total: atoms exact, USD as priced. */
export type HomeAmount = HomeWire<z.infer<typeof homeAmountSchema>>;

/** One direction of one participant (or of a whole coin) in the window. */
export type HomeSide = HomeWire<NonNullable<z.infer<typeof homeSideSchema>>>;

/** One confirmed event, as the thread lists it under its participant. */
export type HomeEvent = HomeWire<z.infer<typeof homeEventSchema>>;

/** A participant's relationship to the viewer, present only in viewer-scoped answers. */
export type HomeRelation = "followed";

/** One participant of a coin in the window: an account or a wallet, with its directions kept apart. */
export type HomeParticipant = HomeWire<z.infer<typeof homeParticipantSchema>>;

/** What the window holds for one coin or presale: the counts the card states and the totals per direction. */
export type HomeActivity = HomeWire<z.infer<typeof homeActivitySchema>>;

/** Why a coin is on the page: the rule that admitted it and the inputs its rank used. */
export type HomeRank = HomeCoin["rank"];

export type HomeCoin = HomeWire<z.infer<typeof homeCoinSchema>>;

export type HomeDexVolume = NonNullable<HomeCoin["dex_volume"]>;

/** A bonding curve coin's curve (`HomeCoin.curve`). */
export type HomeCurve = NonNullable<HomeCoin["curve"]>;

export type HomeCoinsPage = HomeWire<z.infer<typeof homeCoinsPageSchema>>;

export type HomeRecentBuy = NonNullable<HomeCoinsPage["recent_buys"]>[number];

export type HomeCoinsByIds = HomeWire<z.infer<typeof homeCoinsByIdsSchema>>;

export type HomeThreadPage = HomeWire<z.infer<typeof homeThreadPageSchema>>;

export type HomeDiscussionPage = HomeWire<
  z.infer<typeof homeDiscussionPageSchema>
>;

export type HomeFollowingRequest = HomeWire<
  z.infer<typeof homeFollowingRequestSchema>
>;

/** The tape's line: one event by a followed account, with who did it and on which coin. */
export type HomeTapeEvent = HomeWire<z.infer<typeof homeTapeEventSchema>>;

/** How many holders a coin's row and card name. */
export const HOME_TOP_HOLDERS = 10;
/** Presale details may request up to 100 ranked holders for client-side pagination. */
export const HOME_MAX_HOLDERS = 100;

/** One holder: an account (its wallets summed) or a wallet, its balance in atoms, and its share of the total supply in basis points (null without the supply). */
export type HomeHolder = HomeWire<z.infer<typeof homeHolderSchema>>;

export type HomeTopHolders = HomeCoin["top_holders"];

/** How many lines the tape carries: the newest events by people the viewer follows, across every coin. */
export const HOME_TAPE_LIMIT = 12;

/** Default page size, never a cap on leaderboard eligibility. */
export const HOME_TRADERS_LIMIT = 5;
export type HomeTradersQuery = Readonly<{
  search: string;
  page: number;
  limit: number;
}>;
export const HOME_TRADERS_DEFAULT_QUERY: HomeTradersQuery = {
  search: "",
  page: 1,
  limit: HOME_TRADERS_LIMIT,
};
export const SOCIAL_HOME_TRADERS_ROUTE = "GET /api/social/home/traders";
export const SOCIAL_HOME_TRADERS_PATH = "/api/social/home/traders";
export function socialHomeTradersPath(
  window: HomeV1Window,
  query: HomeTradersQuery = HOME_TRADERS_DEFAULT_QUERY,
): string {
  const params = new URLSearchParams({
    window,
    page: String(query.page),
    limit: String(query.limit),
  });
  if (query.search) params.set("search", query.search);
  return `${SOCIAL_HOME_TRADERS_PATH}?${params}`;
}

/** How many of a trader's coins the section carries (newest first); `coins_total` counts them all. */
export const HOME_TRADER_COINS = 12;

/** One coin a trader touched in the window: its identity and the trader's directions in it, kept apart. */
export type HomeTraderCoin = HomeWire<z.infer<typeof homeTraderCoinSchema>>;

/**
 * A trader's portfolio and P&L (the owner's "traders should emphasise PnL
 * and current portfolio"), by the one cost-basis rule every surface uses
 * (`portfolio/cost-basis.ts`): shown only where the account chose a public
 * portfolio; null figures otherwise, and null where a price is stale or a
 * basis is unknown. All-time, whatever the window.
 */
/** Indexed liquid launch-token balances, never inferred from recent activity. */
export type HomeTraderHolding = NonNullable<HomeTrader["holdings"]>[number];

export type HomeTraderPortfolio = HomeTrader["portfolio"];

/** One trader: an account's participation across every shown coin in the window (the sides summed across coins), its portfolio, and the coins it touched. */
export type HomeTrader = HomeWire<z.infer<typeof homeTraderSchema>>;

export type HomeTradersPage = HomeWire<z.infer<typeof homeTradersPageSchema>>;

export type HomeFollowingResponse = HomeWire<
  z.infer<typeof homeFollowingResponseSchema>
>;

/** The home page's query string, as the route and the page both parse it. */
export type HomeQuery = Readonly<{
  /** `HOME_TRENDING_WINDOWS`: the Trending tab picks any of them, whatever its sort. */
  window: HomeTrendingWindow;
  sort: HomeSort;
  /** Which coins are listed (`HOME_STAGES`). */
  stage: HomeStage;
  /** Only coins with at least this many distinct participants in the window (0: every coin). */
  minParticipants: number;
  age: HomeAge;
  /** Only coins that trade in the app. */
  tradable: boolean;
  /** Only coins with the Known deployer badge (`verified_team`). */
  knownDeployer: boolean;
  limit: number;
  /** The page asked for, 1-based; ignored behind a cursor. */
  page: number;
  cursor: string | null;
  /** Also answer `ranked` (`ranked=1`). Only Blast mode Discover asks, so a client loaded before the field never receives it. */
  ranked?: boolean;
  /** Let Trending list presales not trading yet and live curves traded in the window (`HOME_PRESALES_PARAM`). Only Home asks; the path carries it on Trending's sorts only (`isTrendingSort`), so other orders keep one URL. */
  presales?: boolean;
  /** 24h Trending with dex_swaps=1 can omit markets with a confirmed zero trade count. */
  hideZeroTrades?: true;
  /** Select launches and community markets before counting and paging. */
  communityOnly?: true;
  /** Rank markets over $1,000 in 24h volume by daily change before the volume tail. */
  dailyGainers?: true;
  /** Seat Trending's paid spots; only a list that shows the Boosted mark asks. */
  promoted?: true;
  minuteChange?: true;
  /** Also read the price a 5m or 6h window opened at (`HOME_WINDOW_OPEN_PARAM`); the path carries it on those two only. */
  windowOpen?: true;
}>;
/** A query for the old Home's reads (Discover, its pages): only `HOME_V1_WINDOWS`. */
export type HomeV1Query = HomeQuery & Readonly<{ window: HomeV1Window }>;

export const HOME_DEFAULT_QUERY: HomeV1Query = Object.freeze({
  window: HOME_DEFAULT_WINDOW,
  sort: HOME_DEFAULT_SORT,
  stage: "all",
  minParticipants: 0,
  age: "all",
  tradable: false,
  knownDeployer: false,
  limit: HOME_PAGE_DEFAULT,
  page: 1,
  cursor: null,
});

/** The Discover path for a query, with defaults left out so equal views share one URL. */
export function socialHomePath(query: Partial<HomeQuery>): string {
  const params = new URLSearchParams();
  if (query.window !== undefined && query.window !== HOME_DEFAULT_WINDOW)
    params.set("window", query.window);
  if (query.sort !== undefined && query.sort !== HOME_DEFAULT_SORT)
    params.set("sort", query.sort);
  setFilterParams(params, query);
  if (query.limit !== undefined && query.limit !== HOME_PAGE_DEFAULT)
    params.set("limit", String(query.limit));
  setPageParams(params, query);
  const text = params.toString();
  return text ? `${SOCIAL_HOME_PATH}?${text}` : SOCIAL_HOME_PATH;
}

/** The stage, the filters and, on Trending only, the presales flag, in `socialHomePath`'s order. */
function setFilterParams(params: URLSearchParams, query: Partial<HomeQuery>) {
  if (query.stage !== undefined && query.stage !== "all")
    params.set("stage", query.stage);
  if (query.minParticipants !== undefined && query.minParticipants > 0)
    params.set("min_participants", String(query.minParticipants));
  if (query.age !== undefined && query.age !== "all")
    params.set("age", query.age);
  if (query.tradable) params.set("tradable", "1");
  if (query.knownDeployer) params.set("known_deployer", "1");
  setTrendingParams(params, query);
}

function setTrendingParams(params: URLSearchParams, query: Partial<HomeQuery>) {
  if (query.presales && isTrendingSort(query.sort ?? HOME_DEFAULT_SORT))
    params.set(HOME_PRESALES_PARAM, "1");
  if (query.communityOnly) params.set("community_only", "1");
  if (query.promoted && query.sort === "trending") params.set(HOME_PROMOTED_PARAM, "1");
  if (query.minuteChange && query.window === "1m") params.set("minute_change", "1");
  if (query.windowOpen && (query.window === "5m" || query.window === "6h")) params.set(HOME_WINDOW_OPEN_PARAM, "1");
  if (query.window === "24h" && query.stage === "all" && query.sort === "trending") {
    if (query.dailyGainers) params.set("daily_gainers", "1");
    if (query.hideZeroTrades) params.set("hide_zero_trades", "1");
  }
}

/** The page, cursor and `ranked` flag, last in `socialHomePath`'s order. */
function setPageParams(params: URLSearchParams, query: Partial<HomeQuery>) {
  if (query.page !== undefined && query.page > 1)
    params.set("page", String(query.page));
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.ranked) params.set("ranked", "1");
}

/** `GET /api/social/home/coins` for these sales (order kept). */
export function socialHomeCoinsPath(
  presaleIds: readonly string[],
  window: HomeV1Window,
  holderLimit?: number,
): string {
  const params = new URLSearchParams();
  for (const id of presaleIds) params.append("presale", id);
  if (window !== HOME_DEFAULT_WINDOW) params.set("window", window);
  if (holderLimit !== undefined)
    params.set("holder_limit", String(holderLimit));
  return `${SOCIAL_HOME_COINS_PATH}?${params.toString()}`;
}

/** `GET /api/social/home/activity` for one coin: a sale's by its presale id, a curve coin's by its type. */
export function socialHomeActivityPath(
  coinKey: string,
  window: HomeV1Window,
  cursor: string | null = null,
  at?: number,
  exactTradeUsd = false,
  minTradeUsd?: number,
): string {
  const params = new URLSearchParams(coinKey.includes("::") ? { coin: coinKey } : { presale: coinKey });
  if (window !== HOME_DEFAULT_WINDOW) params.set("window", window);
  if (cursor) params.set("cursor", cursor);
  if (exactTradeUsd) params.set("exact_trade_usd", "1");
  if (minTradeUsd !== undefined) params.set("min_trade_usd", String(minTradeUsd));
  if (at !== undefined) params.set("at", String(at));
  return `${SOCIAL_HOME_ACTIVITY_PATH}?${params.toString()}`;
}

/** `GET /api/social/home/discussion` for one sale. */
export function socialHomeDiscussionPath(
  presaleId: string,
  cursor: string | null = null,
): string {
  const params = new URLSearchParams({ presale: presaleId });
  if (cursor) params.set("cursor", cursor);
  return `${SOCIAL_HOME_DISCUSSION_PATH}?${params.toString()}`;
}

/** A participant's key: an account by callsign, a wallet by address. */
export function homeParticipantKey(actor: FeedItemActor): string {
  return actor.type === "account"
    ? `c:${actor.callsign}`
    : `w:${actor.address}`;
}

/** Public, available P&L is required to appear in the homepage leaderboard. */
export function hasPublicPnl(trader: HomeTrader): boolean {
  return (
    (trader.performance_public ?? trader.portfolio.public) &&
    trader.portfolio.pnl_usd !== null
  );
}

/** Public cross-asset indexed actions. This is separate from the grouped Home thread. */
export const SOCIAL_HOME_ACTIVITY_STREAM_ROUTE =
  "GET /api/social/home/activity-stream";
export const SOCIAL_HOME_ACTIVITY_STREAM_PATH =
  "/api/social/home/activity-stream";
export const HOME_ACTIVITY_STREAM_KINDS = [
  "trade_buy",
  "trade_sell",
  "presale_commit",
] as const;
export type HomeActivityStreamKind =
  (typeof HOME_ACTIVITY_STREAM_KINDS)[number];
export type HomeActivityStreamEvent = HomeWire<
  z.infer<typeof homeActivityStreamEventSchema>
>;
export type HomeActivityStreamPage = HomeWire<
  z.infer<typeof homeActivityStreamPageSchema>
>;
