// The live servers' version of this contract. Tabs opened before the new website still read it, so it stays as it was.
import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "../../../lib/sui/ids.ts";
import { MARKET_STREAM_BUDGET, displayPriceCoinSchema, frameDayChange, type CoinStatsFrame } from "../../launchpad-contract/market-stream.ts";
import { POOL_KEY } from "../../launchpad-contract/venues.ts";
import { APP_HOME_BONDING_MIN_BPS, APP_HOME_COLUMN_ROWS, APP_HOME_COLUMNS, appHomeColumnOf, type AppHome, type AppHomeCoin, type AppHomeColumn } from "./app-home.ts";
import type { DiscoveryRow } from "../../launchpad-discovery/rows.ts";
import { coinCatalog } from "../coins/coin-catalog.ts";
import { createQuotes, CREATE_TEST_SUI_QUOTE_TYPE, CREATE_TOKEN_DECIMALS, ORIGINAL_QUOTES } from "./create.ts";
import { HOME_WINDOWS, type HomeWindow } from "./home.ts";

/**
 * The app Home's shared lane feed: one topic per column (`home:new`, `home:graduating`,
 * `home:graduated`). Every tab on a lane reads the same frames, so the relay's work and the
 * upstream pool topics are per process, not per tab.
 *
 * - The API (the one lease holder) reads the Launches board (`APP_HOME_LAUNCHES_WINDOW`) every
 *   `HOME_LANES_PUBLISH_MS` and stores each lane's coins and order in Redis
 *   (`homeLanesSnapshotKey`).
 * - Each hints process polls that key, holds the lanes' pools on its one upstream socket, keeps the
 *   newest `coin_stats` per coin, adds New launches from the discovery stream at once, ranks New and
 *   Bonding by the newest fill, and sends each changed lane at most once per `HOME_LANE_FLUSH_MS`
 *   (latest wins).
 * - A tab joins a lane by `set` (`home_lanes`) after the hello says `home_lanes: true`, gets the lane
 *   in snapshot parts, then deltas: `add` (new coins), `stat` (changed numbers), `drop`, `order`.
 *
 * A coin appears once per lane, slim (short keys), with the numbers of each window known. An order names
 * the four windows; one nobody read is empty.
 */
export const HOME_LANE_TOPICS: Readonly<Record<AppHomeColumn, string>> = Object.freeze({
  new: "home:new",
  graduating: "home:graduating",
  graduated: "home:graduated",
});
export const HOME_LANE_EVENT = "home_lane";
/** How often the API refreshes lane membership: the app Home read's own cache life (`s-maxage=10`). */
export const HOME_LANES_PUBLISH_MS = 10_000;
/** The lanes key lapses this long after the publisher's last pass: hints processes then call their lanes stale. */
export const HOME_LANES_FRESH_MS = 6 * HOME_LANES_PUBLISH_MS;
/** How often a hints process sends each changed lane. */
export const HOME_LANE_FLUSH_MS = 500;
/** The most coins one lane holds: a full order in every window (the board read today fills one, 20). */
export const HOME_LANE_MAX_COINS = APP_HOME_COLUMN_ROWS * HOME_WINDOWS.length;
/**
 * The most pools all three lanes hold on one hints process (ours): the relay's upstream connection
 * takes `MARKET_STREAM_BUDGET.maxTopics` (192) topics in all, and coin pages need the rest. The board
 * read today lists at most 60 coins, so every row streams, and so does a coin a launch displaced. A pool
 * the full topic table turns away is held once a topic frees, and moves with the lanes' read till then.
 */
export const HOME_LANE_MAX_POOLS = 96;
/** The redis value is bounded: 3 lanes of `HOME_LANE_MAX_COINS` slim coins fit with room. */
export const HOME_LANES_SNAPSHOT_MAX_BYTES = 262_144;
export const HOME_LANE_MAX_FRAME_BYTES = MARKET_STREAM_BUDGET.maxChunkBytes;

const encoder = new TextEncoder();
const ms = z.number().int().nonnegative();
/** Dollars to the cent, as the rows show them. */
const usd = z.string().max(40).regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/);
const bps = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const flow = z.tuple([usd.nullable(), bps.nullable()]);
const TALLY_MAX = 1_000_000_000;
const tally = z.number().int().nonnegative().max(TALLY_MAX);
/** Raise-coin atoms. */
const atoms = z.string().max(40).regex(/^(0|[1-9][0-9]*)$/);
const CURVE_STAGES = ["opening_round", "live", "migration_ready", "migrated"] as const;
type CurveStage = (typeof CURVE_STAGES)[number];

/**
 * A coin's numbers: `k` checkpoint (0 when they come from the read), `t` when observed (ms), `l` curve
 * stage, `m` market cap USD, `c` 24 h move (bps), `h` holders, `p` bonding progress (bps), `w` each
 * window's [volume USD, move bps], `a` the newest trade (ms; the read's, a stream frame names none).
 * `mt` and `ct`: when `m` and `c` were observed, where that is not `t`, the newest figure's time (0 when nobody knows).
 */
export const homeLaneStatSchema = z.strictObject({
  k: ms,
  t: ms,
  l: z.enum(CURVE_STAGES).nullable(),
  m: usd.nullable(),
  c: bps.nullable(),
  h: z.number().int().nonnegative().nullable(),
  p: z.number().int().min(0).max(10_000).nullable(),
  w: z.strictObject({ "5m": flow, "1h": flow, "6h": flow, "24h": flow }).partial(),
  a: ms.optional(),
  mt: ms.optional(),
  ct: ms.optional(),
});
export type HomeLaneStat = Readonly<z.infer<typeof homeLaneStatSchema>>;

const objectId = z.string().regex(SUI_OBJECT_ID_PATTERN);
const quote = z.union([
  z.number().int().min(0).max(ORIGINAL_QUOTES - 1),
  z.strictObject({ t: z.string().max(326).regex(/^[\w:<>,]+$/), s: z.string().min(1).max(32), d: z.number().int().min(0).max(18) }),
]);

/**
 * One coin of a lane: `i` its id in this lane (stable while it stays), the fields a row and a grid card
 * show, and `s` its numbers. `launch` is left out when `pool` is its curve (`homeLaneLaunchId`). `q` is the raise number of an original quote, or the quote itself for any other.
 * `cl` is the curve's stage at the read (null without a curve), `g` when it graduated, `kd` 1 when the deployer is known.
 * `r` is a raising presale's sale: [raised, target, backers, start, end] (`born` is then its opening).
 */
export const homeLaneCoinSchema = z.strictObject({
  i: z.number().int().min(0).max(65_535),
  coin: displayPriceCoinSchema,
  sym: z.string().min(1).max(32),
  name: z.string().min(1).max(64),
  icon: z.string().max(256).regex(/^https:\/\/\S+$/).optional(),
  v: z.literal(1).optional(),
  kd: z.literal(1).optional(),
  dec: z.number().int().min(0).max(18),
  x: z.string().min(1).max(32),
  venue: z.string().max(32),
  tr: z.boolean(),
  born: ms.nullable(),
  g: ms.optional(),
  pool: z.string().regex(POOL_KEY).nullable(),
  launch: objectId.optional(),
  sale: objectId.optional(),
  r: z.tuple([atoms, atoms, tally, ms, ms]).optional(),
  q: quote,
  cl: z.enum(CURVE_STAGES).nullable(),
  s: homeLaneStatSchema,
});
export type HomeLaneCoin = Readonly<z.infer<typeof homeLaneCoinSchema>>;

const order = z.array(z.number().int().min(0).max(65_535)).max(APP_HOME_COLUMN_ROWS);
const windowsOrder = z.strictObject({ "5m": order, "1h": order, "6h": order, "24h": order });
export type HomeLaneOrder = Readonly<Record<HomeWindow, readonly number[]>>;

/**
 * One `home_lane` frame. With `part` ([index, count]) it is part of a snapshot: part 0 replaces the
 * lane, carries its `order`, and the lane is whole after the last part; every part carries the
 * lane's current `seq`. Without it, it is a delta on the lane as held: `drop` removes, `add` adds (or
 * replaces), `stat` merges numbers, `order` replaces the order. Each delta's `seq` is one more than
 * the last frame's, so a gap is seen.
 */
export const homeLaneFrameSchema = z.strictObject({
  lane: z.enum(APP_HOME_COLUMNS),
  seq: z.number().int().nonnegative(),
  part: z.tuple([z.number().int().nonnegative(), z.number().int().positive()]).refine(([index, count]) => index < count).optional(),
  add: z.array(homeLaneCoinSchema).max(HOME_LANE_MAX_COINS).optional(),
  stat: z.array(homeLaneStatSchema.extend({ i: z.number().int().min(0).max(65_535) })).max(HOME_LANE_MAX_COINS).optional(),
  drop: z.array(z.number().int().min(0).max(65_535)).max(HOME_LANE_MAX_COINS).optional(),
  order: windowsOrder.optional(),
});
export type HomeLaneFrame = Readonly<z.infer<typeof homeLaneFrameSchema>>;
export type HomeLaneStatUpdate = HomeLaneStat & Readonly<{ i: number }>;

/** Lane membership as the API reads it: coins (their `i` is their index) and each window's order. */
const laneMembership = z.strictObject({
  coins: z.array(homeLaneCoinSchema).max(HOME_LANE_MAX_COINS),
  order: windowsOrder,
}).refine(({ coins, order }) => coins.every((coin, index) => coin.i === index) &&
  HOME_WINDOWS.every((window) => order[window].every((i) => i < coins.length) && new Set(order[window]).size === order[window].length));
export const homeLanesSnapshotSchema = z.strictObject({
  kind: z.literal("home_lanes"),
  revision: z.number().int().positive(),
  clock_ms: ms,
  lanes: z.strictObject({ new: laneMembership, graduating: laneMembership, graduated: laneMembership }),
});
export type HomeLanesSnapshot = Readonly<z.infer<typeof homeLanesSnapshotSchema>>;
export type HomeLaneMembership = HomeLanesSnapshot["lanes"][AppHomeColumn];
export const homeLanesSnapshotKey = (namespace: string) => `${namespace}:home-lanes:v2`;

export const homeLaneEvent = (json: string) => `event: ${HOME_LANE_EVENT}\ndata: ${json}\n\n`;

/** At most `max` UTF-16 units, cut between characters. */
function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const char of text) {
    if (out.length + char.length > max) break;
    out += char;
  }
  return out;
}
// Open tabs only understand the original seven numbers. A later quote travels in full.
const quoteOf = (type: string, symbol: string, decimals: number): HomeLaneCoin["q"] => {
  const number = coinCatalog().raise.find((coin) => coin.coinType === type)?.raiseOrder;
  return number !== undefined && number < ORIGINAL_QUOTES ? number : { t: type, s: truncate(symbol, 32), d: decimals };
};
const curveStage = (value: string | null | undefined): CurveStage | null => CURVE_STAGES.includes(value as CurveStage) ? value as CurveStage : null;

/** A read's dollars when they are the window's total; a sum that leaves an unpriced trade out is unknown. */
function readVolume({ volume_usd: volume, dex_volume: dex, activity }: AppHomeCoin): string | null {
  const whole = dex ? dex.usd_complete : [...activity.bought, ...activity.sold, ...activity.committed].every((amount) => amount.usd_complete);
  return whole ? usdOrNull(volume) : null;
}

/** A read row as a lane coin with the read's numbers (`k` 0: any streamed stat is newer). */
export function homeLaneCoinOf(coin: AppHomeCoin, i: number, window: HomeWindow, clockMs: number): HomeLaneCoin {
  const icon = coin.icon_url && /^https:\/\/\S+$/.test(coin.icon_url) && coin.icon_url.length <= 256 ? coin.icon_url : undefined;
  const raising = coin.lifecycle === "migrated" ? null : coin.sale;
  return {
    i, coin: coin.coin_type, sym: truncate(coin.symbol, 32), name: truncate(coin.name, 64),
    ...(icon ? { icon } : {}), ...(coin.verified_team ? { v: 1 as const } : {}), ...(coin.known_deployer ? { kd: 1 as const } : {}),
    dec: coin.decimals, x: truncate(coin.lifecycle, 32), venue: truncate(coin.venue, 32), tr: coin.tradable,
    born: coin.launched_ms ?? raising?.start_ms ?? null, ...(coin.graduated_ms ? { g: coin.graduated_ms } : {}),
    pool: coin.pool_key ?? null, ...(coin.launch_id && coin.pool_key !== `blast_curve:${coin.launch_id}` ? { launch: coin.launch_id } : {}), ...(coin.presale_id ? { sale: coin.presale_id } : {}),
    ...(raising ? { r: [raising.raised, raising.raise_target, Math.min(raising.participants, TALLY_MAX), raising.start_ms, raising.end_ms] } : {}),
    q: quoteOf(coin.quote.type, coin.quote.symbol, coin.quote.decimals), cl: curveStage(coin.curve?.lifecycle),
    s: {
      // Bounded like the stream's: a figure past the frame's limits is unknown, and never stops the other coins' lanes.
      // The lanes' own clock says that the price has no time (`homeLanesClock`).
      k: 0, t: coin.price_as_of_ms ?? clockMs, l: curveStage(coin.curve?.lifecycle), m: usdOrNull(coin.market_cap_usd), c: bpsOrNull(coin.change_24h_bps),
      h: coin.holders, p: coin.progress_bps, w: { [window]: [readVolume(coin), null] }, ...(coin.last_trade_ms === null ? {} : { a: coin.last_trade_ms }),
    },
  };
}

/**
 * A launch from the discovery stream's New page as a New lane coin, or null when New would not list
 * it (the read's rules: a live curve under `APP_HOME_BONDING_MIN_BPS`, a quote Create raises other than test SUI, a
 * ticker). The stream's row has no coin decimals: Create's are taken (Home reads none for a curve).
 */
export function homeLaneLaunchOf(row: DiscoveryRow, i: number, atMs: number): HomeLaneCoin | null {
  const q = createQuotes().find((each) => each.quote_type === row.quoteType);
  if (row.lifecycle !== "live" || !row.symbol || !q || row.quoteType === CREATE_TEST_SUI_QUOTE_TYPE) return null;
  if (row.progressBps === null || row.progressBps >= APP_HOME_BONDING_MIN_BPS) return null;
  const parsed = homeLaneCoinSchema.safeParse({
    i, coin: row.coinType, sym: truncate(row.symbol, 32), name: truncate(row.name || row.symbol, 64),
    ...(row.iconUrl && /^https:\/\/\S+$/.test(row.iconUrl) && row.iconUrl.length <= 256 ? { icon: row.iconUrl } : {}),
    ...(row.verifiedTeam ? { v: 1 } : {}),
    dec: CREATE_TOKEN_DECIMALS, x: "live", venue: "blast_curve", tr: true, born: row.createdAtMs,
    pool: `blast_curve:${row.launchId}`, q: quoteOf(q.quote_type, q.symbol, q.decimals), cl: "live",
    s: { k: 0, t: atMs, l: "live", m: null, c: null, h: null, p: row.progressBps, w: {} },
  });
  return parsed.success ? parsed.data : null;
}

/** The rows a lane can carry. A coin type may be longer than the stream takes, and one such row would refuse all three lanes. */
const streamable = (rows: readonly AppHomeCoin[] = []) => rows.filter(({ coin_type }) => displayPriceCoinSchema.safeParse(coin_type).success);

/**
 * The clock of a board's lanes: the read's, or just before it when a price was observed at that very moment. A coin
 * without a price's time takes this clock, so it says "no time" and nothing else.
 */
export function homeLanesClock({ clock_ms, columns, promoted = [] }: Pick<AppHome, "clock_ms" | "columns" | "promoted">): number {
  const times = new Set([...APP_HOME_COLUMNS.flatMap((column) => columns[column]), ...promoted].map((coin) => coin.price_as_of_ms));
  let clockMs = clock_ms;
  while (times.has(clockMs)) clockMs--;
  return clockMs;
}

/**
 * The lanes from app Home reads: each coin once per lane (first seen wins its identity; each window adds
 * its volume), each window's order as ids. A window without a read has an empty order. A coin with a paid
 * place that its column's rows leave out joins the coins and no order: its numbers stream, and the tab seats it.
 */
export function homeLanesOf(reads: Readonly<Partial<Record<HomeWindow, AppHome>>>, clockMs: number): HomeLanesSnapshot["lanes"] {
  const promoted = HOME_WINDOWS.flatMap((window) => streamable(reads[window]?.promoted).map((row) => ({ row, window })));
  const lane = (column: AppHomeColumn): HomeLaneMembership => {
    const coins: HomeLaneCoin[] = [];
    const ids = new Map<string, number>();
    const order = {} as Record<HomeWindow, number[]>;
    for (const window of HOME_WINDOWS) {
      order[window] = [];
      for (const row of streamable(reads[window]?.columns[column])) {
        let i = ids.get(row.coin_type);
        if (i === undefined) {
          i = coins.length;
          ids.set(row.coin_type, i);
          coins.push(homeLaneCoinOf(row, i, window, clockMs));
        } else {
          const known = coins[i]!;
          coins[i] = { ...known, s: { ...known.s, w: { ...known.s.w, [window]: [readVolume(row), null] } } };
        }
        if (!order[window].includes(i)) order[window].push(i);
      }
    }
    for (const { row, window } of promoted) {
      if (appHomeColumnOf(row) !== column || ids.has(row.coin_type) || coins.length === HOME_LANE_MAX_COINS) continue;
      ids.set(row.coin_type, coins.length);
      coins.push(homeLaneCoinOf(row, coins.length, window, clockMs));
    }
    return { coins, order };
  };
  return { new: lane("new"), graduating: lane("graduating"), graduated: lane("graduated") };
}

const stage = (value: string | null) => CURVE_STAGES.indexOf(value as CurveStage);
const later = (a: HomeLaneStat["l"], b: HomeLaneStat["l"]) => stage(b) > stage(a) ? b : a;

/**
 * What the stream has said of a coin, up to its frame of checkpoint `k` and time `t`. Undefined: it never named the
 * figure, so the read's stands. Null: it called the figure unknown, and no older one may stand in for it.
 */
export type HomeLaneStream = Omit<HomeLaneStat, "m" | "c" | "w" | "a" | "mt" | "ct"> & Readonly<{
  m?: HomeLaneStat["m"];
  c?: HomeLaneStat["c"];
  w: Readonly<Partial<Record<HomeWindow, readonly [volume: string | null | undefined, move: number | null | undefined]>>>;
  at: FigureTimes;
}>;
/** When each figure was last observed (`w`: the windows); 0 when it never was, or nobody knows. */
type FigureTimes = Readonly<Record<"m" | "c" | "h" | "p" | "w", number>>;
const FIGURES = ["m", "c", "h", "p", "w"] as const;
const timesOf = (time: (figure: (typeof FIGURES)[number]) => number) => Object.fromEntries(FIGURES.map((figure) => [figure, time(figure)])) as FigureTimes;

/** A window's dollars, when they are its total: with an unpriced trade they are a part of it, and no trades is zero, though the frame's volume is null then too. */
function windowVolume(flow: Readonly<{ trades?: number | null; unpriced?: number | null; volume_usd?: string | null }>, streamed: string | null | undefined): string | null | undefined {
  if (flow.trades === 0) return "0";
  if (flow.unpriced) return null;
  // An older server doesn't say whether a trade had no price, so its dollars never fill in a total called unknown.
  if (flow.volume_usd === undefined || (flow.unpriced === undefined && streamed === null)) return undefined;
  return usdOrNull(flow.volume_usd);
}
const said = <T, U>(value: T | undefined, read: (value: T) => U): U | undefined => value === undefined ? undefined : read(value);

/**
 * A `coin_stats` frame as lane numbers. A whole window sent as null is unknown, volume and move both. A null market
 * figure is unknown too for a coin on the launchpad (its frames name a `lifecycle`), or once the stream had it: for any
 * other coin the stream may never keep it, and the read does.
 */
export function homeLaneStatOf(frame: CoinStatsFrame, streamed?: HomeLaneStream): HomeLaneStream {
  const w: Partial<Record<HomeWindow, HomeLaneStream["w"][HomeWindow]>> = {};
  for (const window of HOME_WINDOWS) {
    const each = frame.windows?.[window];
    if (each === null) w[window] = [null, null];
    else if (each) w[window] = [windowVolume(each, streamed?.w[window]?.[0]), said(each.change_bps, bpsOrNull)];
  }
  const market = <T>(value: T | null | undefined, known: T | null | undefined) =>
    value === null && known === undefined && !frame.lifecycle ? undefined : value;
  const move = frame.market === null && !w["24h"] ? null : said(frameDayChange(frame), bpsOrNull);
  const figures = {
    h: frame.holders ?? null, p: frame.progress_bps ?? null, w,
    m: market(frame.market === null ? null : said(frame.market?.market_cap_usd, usdOrNull), streamed?.m),
    c: w["24h"]?.[1] === undefined ? market(move, streamed?.c) : move,
  };
  const named = {
    m: figures.m !== undefined, c: figures.c !== undefined, h: figures.h !== null, p: figures.p !== null,
    w: Object.values(w).some(([volume]) => volume !== undefined),
  };
  return { k: frame.checkpoint, t: frame.timestamp_ms, l: curveStage(frame.lifecycle), ...figures, at: timesOf((figure) => named[figure] ? frame.timestamp_ms : 0) };
}

/** A decimal cut to the cent (the rows show no finer), or null when negative or invalid. */
function usdOrNull(value: string | null | undefined): string | null {
  const parts = value?.match(/^([0-9]+)(?:\.([0-9]+))?$/);
  if (!parts) return null;
  const whole = parts[1]!.replace(/^0+(?=[0-9])/, "");
  const cents = parts[2]?.slice(0, 2);
  const cut = cents ? `${whole}.${cents}` : whole;
  return usd.safeParse(cut).success ? cut : null;
}

/** Basis points (a stream string or a read's number) as a whole number, or null when missing, not an integer, or past ±1e9. */
export function bpsOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && bps.safeParse(parsed).success ? parsed : null;
}

/**
 * The newer of two numbers for one coin, as a tab merges them: the newest checkpoint wins, a figure without a value
 * keeps the last known, and a curve never goes back a stage. So a figure that is unknown now never reaches a tab this
 * way: the server sends that coin whole (`homeLaneNeedsWhole`).
 */
export function mergeHomeLaneStat(current: HomeLaneStat | undefined, next: HomeLaneStat): HomeLaneStat {
  if (!current) return ringed(next);
  if (current.k > next.k || (current.k === next.k && current.t > next.t)) return ringed(current);
  const l = later(current.l, next.l);
  const w = { ...current.w };
  for (const window of HOME_WINDOWS) {
    const [volume, change] = next.w[window] ?? [null, null];
    const known = current.w[window];
    if (volume != null || change != null) w[window] = [volume ?? known?.[0] ?? null, change ?? known?.[1] ?? null];
  }
  return {
    ...next,
    l,
    h: next.h ?? current.h,
    p: fullRing(l) ? 10_000 : next.p ?? current.p,
    c: next.c ?? current.c,
    m: next.m ?? current.m,
    w,
    ...lastTrade(current.a, next.a),
  };
}

const older = (a: Pick<HomeLaneStat, "k" | "t">, b: Pick<HomeLaneStat, "k" | "t">) => a.k < b.k || (a.k === b.k && a.t < b.t);

/** Whether a tab that holds `held` cannot reach `next` by merging it: a known figure is unknown now, or `next` is dated earlier. */
export function homeLaneNeedsWhole(held: HomeLaneStat, next: HomeLaneStat): boolean {
  const gone = (before: unknown, now: unknown) => before != null && now == null;
  return older(next, held) || gone(held.m, next.m) || gone(held.c, next.c) || gone(held.h, next.h) || gone(held.p, next.p) ||
    HOME_WINDOWS.some((window) => [0, 1].some((n) => gone(held.w[window]?.[n], next.w[window]?.[n])));
}

/** What the stream has said so far and its next frame: the newest checkpoint wins, and what the frame does not name stays, with its own time. */
export function mergeHomeLaneStream(held: HomeLaneStream | undefined, next: HomeLaneStream): HomeLaneStream {
  if (!held) return next;
  if (older(next, held)) return held;
  const w = { ...held.w };
  for (const window of HOME_WINDOWS) {
    const named = next.w[window];
    if (named) w[window] = [named[0] === undefined ? held.w[window]?.[0] : named[0], named[1] === undefined ? held.w[window]?.[1] : named[1]];
  }
  return {
    ...next, l: later(held.l, next.l), h: next.h ?? held.h, p: next.p ?? held.p,
    m: next.m === undefined ? held.m : next.m, c: next.c === undefined ? held.c : next.c, w,
    at: timesOf((figure) => next.at[figure] || held.at[figure]),
  };
}

/** A coin as the API last read it. `priced`: its `t` is the price's time, not only the read's own clock. */
export type HomeLaneRead = Readonly<{ stat: HomeLaneStat; priced: boolean }>;
export const homeLaneReadOf = (stat: HomeLaneStat, clockMs: number): HomeLaneRead => ({ stat, priced: stat.t !== clockMs });

/**
 * A coin's figures for the tabs. Each is the stream's, value or unknown, unless the stream never named it or the read
 * has a value from after the stream's word: at the same moment the stream's word stands. Each keeps its own time, so an
 * old cap never passes for a new one, nor holds back a newer move.
 */
export function shownHomeLaneStat({ stat: read, priced }: HomeLaneRead, stream: HomeLaneStream | undefined): HomeLaneStat {
  if (!stream) return ringed(read);
  const readAt = priced ? read.t : 0;
  const pick = <T>(figure: keyof FigureTimes, theirs: T | null | undefined, ours: T | null | undefined): [T | null, number] =>
    ours === undefined || (theirs != null && readAt > stream.at[figure]) ? [theirs ?? null, readAt] : [ours, stream.at[figure]];
  const [m, capAt] = pick("m", read.m, stream.m);
  const [c, moveAt] = pick("c", read.c, stream.c);
  const [h] = pick("h", read.h, stream.h ?? undefined);
  const [p, progressAt] = pick("p", read.p, stream.p ?? undefined);
  const w: Partial<Record<HomeWindow, [string | null, number | null]>> = {};
  for (const window of HOME_WINDOWS) {
    const [ours, theirs] = [stream.w[window], read.w[window]];
    // The day's move stands in two places, which say the same.
    if (ours || theirs) w[window] = [pick("w", theirs?.[0], ours?.[0])[0], window === "24h" ? c : (ours?.[1] === undefined ? theirs?.[1] : ours[1]) ?? null];
  }
  // A holder count says nothing of the market, so it never moves the time of its figures.
  const t = Math.max(capAt, moveAt, progressAt, stream.at.w) || read.t;
  return ringed({
    k: stream.k, t, l: later(read.l, stream.l), h, p, m, c, w, ...lastTrade(read.a, undefined),
    ...(capAt === t ? {} : { mt: capAt }), ...(moveAt === t ? {} : { ct: moveAt }),
  });
}

/** Ready to migrate and migrated fill the ring. */
const fullRing = (l: HomeLaneStat["l"]) => l === "migration_ready" || l === "migrated";
/** The stat with a full ring when its stage fills it. */
const ringed = (stat: HomeLaneStat): HomeLaneStat => (fullRing(stat.l) && stat.p !== 10_000 ? { ...stat, p: 10_000 } : stat);

/** The newer of two last-trade times, as a stat's `a` (absent when neither knows one). */
export function lastTrade(a: number | undefined, b: number | undefined): { a?: number } {
  const newest = Math.max(a ?? -1, b ?? -1);
  return newest < 0 ? {} : { a: newest };
}

/**
 * A curve lifecycle frame: the stage it reports, never behind the last known (ready to migrate and
 * migrated fill the ring). A stage it does not name leaves the stream as it was.
 */
export function advanceHomeLaneStat(current: HomeLaneStream, lifecycle: string | null | undefined, checkpoint: number, atMs: number): HomeLaneStream {
  const reported = curveStage(lifecycle);
  if (!reported) return current;
  const l = later(current.l, reported);
  return { ...current, k: Math.max(current.k, checkpoint), t: Math.max(current.t, atMs), l, ...(fullRing(l) ? { p: 10_000, at: { ...current.at, p: atMs } } : {}) };
}

/** Lane body before framing: a snapshot (`whole`) or a delta. */
export type HomeLaneBody = Readonly<{
  whole?: boolean;
  add?: readonly HomeLaneCoin[];
  stat?: readonly HomeLaneStatUpdate[];
  drop?: readonly number[];
  order?: HomeLaneOrder;
}>;

/**
 * The lane's frames, each under `maxBytes` as a whole SSE block. A snapshot is one or more parts; a
 * delta splits its `add` and `stat` lists across frames when they do not fit one. `seq` is the first
 * frame's; the caller adds the count returned. Throws if one coin cannot fit a frame (it cannot:
 * the schema bounds every field).
 */
export function encodeHomeLaneFrames(lane: AppHomeColumn, seq: number, body: HomeLaneBody, maxBytes = HOME_LANE_MAX_FRAME_BYTES): readonly Uint8Array[] {
  type Item = { kind: "drop"; value: number } | { kind: "add"; value: HomeLaneCoin } | { kind: "stat"; value: HomeLaneStatUpdate };
  // Drops first, so a tab frees its coins before it takes new ones.
  const items: Item[] = [
    ...(body.drop ?? []).map((value) => ({ kind: "drop" as const, value })),
    ...(body.add ?? []).map((value) => ({ kind: "add" as const, value })),
    ...(body.stat ?? []).map((value) => ({ kind: "stat" as const, value })),
  ];
  type Draft = { drop: number[]; add: HomeLaneCoin[]; stat: HomeLaneStatUpdate[]; head: boolean };
  const draftOf = (head: boolean): Draft => ({ drop: [], add: [], stat: [], head });
  const drafts: Draft[] = [draftOf(true)];
  const json = (draft: Draft, index: number, count: number) => JSON.stringify({
    lane, seq: body.whole ? seq : seq + index,
    ...(body.whole ? { part: [index, count] } : {}),
    ...(draft.add.length ? { add: draft.add } : {}),
    ...(draft.stat.length ? { stat: draft.stat } : {}),
    ...(draft.drop.length ? { drop: draft.drop } : {}),
    ...(draft.head && body.order ? { order: body.order } : {}),
  });
  // Room for the part numbers a later count may widen.
  const size = (draft: Draft) => encoder.encode(homeLaneEvent(json(draft, 999, 999))).byteLength;
  // Each list in a frame holds at most `HOME_LANE_MAX_COINS` (the schema's bound) and the frame at most `maxBytes`.
  const fits = (draft: Draft, kind: Item["kind"]) => draft[kind].length <= HOME_LANE_MAX_COINS && size(draft) <= maxBytes;
  for (const item of items) {
    const draft = drafts.at(-1)!;
    draft[item.kind].push(item.value as never);
    if (fits(draft, item.kind)) continue;
    draft[item.kind].pop();
    const next = draftOf(false);
    next[item.kind].push(item.value as never);
    if (size(next) > maxBytes) throw new RangeError("A Home lane coin exceeds one frame.");
    drafts.push(next);
  }
  if (!body.whole && drafts.length === 1 && !items.length && !body.order) return [];
  if (size(drafts[0]!) > maxBytes) throw new RangeError("A Home lane frame exceeds 16 KiB.");
  return drafts.map((draft, index) => encoder.encode(homeLaneEvent(json(draft, index, drafts.length))));
}

/** A lane as a tab holds it. */
export type HomeLaneView = Readonly<{
  coins: ReadonlyMap<number, HomeLaneCoin>;
  order: HomeLaneOrder;
  seq: number;
}>;
/** `view`: the whole lane; `pending`: a snapshot whose parts are still arriving. */
export type HomeLaneState = Readonly<{
  view: HomeLaneView | null;
  pending: (HomeLaneView & Readonly<{ part: number; count: number }>) | null;
}>;
export const EMPTY_HOME_LANE: HomeLaneState = Object.freeze({ view: null, pending: null });
const NO_ORDER: HomeLaneOrder = Object.freeze({ "5m": [], "1h": [], "6h": [], "24h": [] });

/**
 * The lane after one frame, or null when the frame breaks the sequence (a part out of order, a delta
 * before the lane is whole, a gap): the tab then waits for the next snapshot (a new `set` or socket).
 */
export function applyHomeLaneFrame(state: HomeLaneState, frame: HomeLaneFrame): HomeLaneState | null {
  if (frame.part) {
    const [index, count] = frame.part;
    const base = index === 0 ? { coins: new Map<number, HomeLaneCoin>(), order: frame.order ?? NO_ORDER, seq: frame.seq, part: -1, count } : state.pending;
    if (!base || base.part !== index - 1 || frame.seq !== base.seq || count !== base.count) return null;
    const coins = new Map(base.coins);
    for (const coin of frame.add ?? []) coins.set(coin.i, coin);
    const next = { coins, order: base.order, seq: frame.seq, part: index, count };
    if (index + 1 < count) return { view: state.view, pending: next };
    return { view: { coins, order: next.order, seq: frame.seq }, pending: null };
  }
  const view = state.view;
  if (!view || state.pending || frame.seq !== view.seq + 1) return null;
  const coins = new Map(view.coins);
  for (const i of frame.drop ?? []) coins.delete(i);
  for (const coin of frame.add ?? []) coins.set(coin.i, coin);
  for (const { i, ...stat } of frame.stat ?? []) {
    const coin = coins.get(i);
    if (coin) coins.set(i, { ...coin, s: mergeHomeLaneStat(coin.s, stat) });
  }
  return { view: { coins, order: frame.order ?? view.order, seq: frame.seq }, pending: state.pending };
}

/** A coin's launch: its own field, else the curve its pool names. */
export function homeLaneLaunchId(coin: HomeLaneCoin): string | null {
  return coin.launch ?? (coin.pool?.startsWith("blast_curve:") ? coin.pool.slice("blast_curve:".length) : null);
}

/** The lane's coins for one window, in order. */
export function homeLaneRows(view: HomeLaneView, window: HomeWindow): readonly HomeLaneCoin[] {
  return view.order[window].flatMap((i) => view.coins.get(i) ?? []);
}
