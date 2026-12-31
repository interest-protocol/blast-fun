import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "../../../lib/sui/ids.ts";
import { MARKET_STREAM_BUDGET, displayPriceCoinSchema, frameDayChange, type CoinStatsFrame } from "../../launchpad-contract/market-stream.ts";
import { marketCapUsd } from "../../launchpad-contract/market-cap-usd.ts";
import { POOL_KEY } from "../../launchpad-contract/venues.ts";
import { APP_HOME_BONDING_MIN_BPS, APP_HOME_COLUMN_ROWS, APP_HOME_COLUMNS, type AppHome, type AppHomeCoin, type AppHomeColumn } from "./app-home.ts";
import type { DiscoveryRow } from "../../launchpad-discovery/rows.ts";
import { coinCatalog } from "../coins/coin-catalog.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, CREATE_TOKEN_DECIMALS } from "./create.ts";
import { HOME_TRENDING_WINDOWS, HOME_NEW_SPAN_MS, HOME_WINDOWS, type HomeTrendingWindow, type HomeWindow } from "./home.ts";

/**
 * The app Home's shared lane feed: one topic per column (`home:new`, `home:graduating`,
 * `home:graduated`). Every tab on a lane reads the same frames, so the relay's work and the
 * upstream pool topics are per process, not per tab.
 *
 * - The API (the one lease holder) reads the Launches window every
 *   `HOME_LANES_PUBLISH_MS` and stores each lane's coins and order in Redis
 *   (`homeLanesSnapshotKey`).
 * - Each hints process polls that key, holds the lanes' pools on its one upstream socket, keeps the
 *   newest `coin_stats` per coin, adds New launches from the discovery stream at once, and sends each
 *   changed lane at most once per `HOME_LANE_FLUSH_MS` (latest wins).
 * - A tab joins a lane by `set` (`home_lanes`) after the hello says `home_lanes: true`, gets the lane
 *   in snapshot parts, then deltas: `add` (new coins), `stat` (changed numbers), `drop`, `order`.
 *
 * A coin appears once per lane with compact fields and metrics for the windows available.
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
export const HOME_LANE_FLUSH_MS = 200;
/**
 * The most coins one lane holds: the union of its four windows. New and Graduating are the same
 * coins in every window (20); Graduated ranks by window, so its union can reach 80.
 */
export const HOME_LANE_MAX_COINS = APP_HOME_COLUMN_ROWS * HOME_WINDOWS.length;
/**
 * The most pools the three lanes hold on one hints process: every coin they can list, so every row
 * streams. New and Graduating hold 20 each; Graduated's union across windows holds at most
 * `HOME_LANE_MAX_COINS`. Today the publisher reads the 24h window only (`APP_HOME_LAUNCHES_WINDOW`), so
 * the lanes list about 60; the bound still covers a publisher that reads every window. The lanes hold them on their own upstream connection (`LaneUpstream`), apart
 * from the coin pages' one, so it fits the reader's per-connection topic limit with room to spare.
 */
export const HOME_LANE_MAX_POOLS = 2 * APP_HOME_COLUMN_ROWS + HOME_LANE_MAX_COINS;
/** The redis value is bounded: 3 lanes of `HOME_LANE_MAX_COINS` slim coins fit with room. */
export const HOME_LANES_SNAPSHOT_MAX_BYTES = 262_144;
export const HOME_LANE_MAX_FRAME_BYTES = MARKET_STREAM_BUDGET.maxChunkBytes;

const encoder = new TextEncoder();
const ms = z.number().int().nonnegative();
/** Dollars to the cent, as the rows show them. */
const usd = z.string().max(40).regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/);
const coveredUsd = z.string().max(80).regex(/^\d+(?:\.\d+)?$/);
const volumeObservation = z.tuple([coveredUsd.nullable(), z.boolean(), ms, ms]);
const bps = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const flow = z.tuple([usd.nullable(), bps.nullable()]);
const TALLY_MAX = 1_000_000_000;
const tally = z.number().int().nonnegative().max(TALLY_MAX);
/** A window's committed [buys, sells]. */
const trades = z.tuple([tally, tally]);
const share = z.number().int().min(0).max(10_000);
/** Signed dollars to the cent: a window's net buy can be negative. */
const signedUsd = z.string().max(41).regex(/^-?(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/);
/** A window's curve flow: [buyers, sellers, net buy USD]; each null when the coin has no curve. */
const flowStats = z.tuple([tally.nullable(), tally.nullable(), signedUsd.nullable()]);
/** Raise-coin atoms. */
const atoms = z.string().max(40).regex(/^(0|[1-9][0-9]*)$/);
const CURVE_STAGES = ["opening_round", "live", "migration_ready", "migrated"] as const;
type CurveStage = (typeof CURVE_STAGES)[number];

/**
 * A coin's numbers: `k` checkpoint (0 when they come from the read), `t` when observed (ms), `l` curve
 * stage, `m` market cap USD, `c` 24 h move (bps), `h` holders, `p` bonding progress (bps), `w` each
 * window's [volume USD, move bps], `a` the newest trade (ms; the read's, a stream frame names none).
 */
export const homeLaneStatSchema = z.object({
  k: ms,
  t: ms,
  l: z.enum(CURVE_STAGES).nullable(),
  m: usd.nullable(),
  c: bps.nullable(),
  h: z.number().int().nonnegative().nullable(),
  p: z.number().int().min(0).max(10_000).nullable(),
  w: z.object({ "1m": flow, "5m": flow, "1h": flow, "6h": flow, "24h": flow }).partial(),
  /**
   * The last ms each rolling window (`HOME_ROLLING_WINDOWS`) still holds a trade by the stream's buckets. The
   * reader sends no frame as trades leave a short window, so once the clock passes this the window is empty:
   * hints pushes the rolled number, and a tab that missed the push shows none past it. `1m` is the last
   * 60 s to within one 10 s slice, and only trader-stats clients get it. `0` says the stream's buckets no
   * longer own the window (a newer read replaced it): its volume is exactly as given, unknown included,
   * and it has no deadline.
   */
  wu: z.object({ "1m": ms, "5m": ms }).partial().optional(),
  a: ms.optional(),
  /** Checkpoint time at which this holder count was observed. */
  ht: ms.optional(),
  /** Checkpoint of the holder observation, carried with its time. */
  hk: ms.optional(),
  /** Checkpoint that installed this holder snapshot. */
  hs: ms.optional(),
  /** Five-minute holder baseline: [current, at window start, checkpoint, observation time, expiry]. */
  hb: z.tuple([ms, ms, ms, ms, ms]).optional(),
  /** Covered 24h market volume: [USD, complete, checkpoint, checkpoint time]. */
  dv: volumeObservation.optional(),
  /** Covered five-minute market volume, in the same format as dv. */
  rv: volumeObservation.optional(),
  /** Each window's committed [buys, sells], from `coin_stats` or the live curve's opening snapshot. */
  n: z.object({ "5m": trades, "1h": trades, "6h": trades, "24h": trades }).partial().optional(),
  /** When `n` was counted: a stat whose time moves on without new counts keeps this one. */
  nt: ms.optional(),
  /** The creator wallet: [share of supply held (bps), sold any]; null when the indexer does not know. */
  dw: z.tuple([share.nullable(), z.boolean().nullable()]).optional(),
  /** Share of supply (bps) the 10 largest wallets hold; null when the indexer does not know. */
  t10: share.nullable().optional(),
  /** Share (bps) the launch's snipers still hold; null without a curve. */
  sn: share.nullable().optional(),
  /** Share (bps) the launcher's one-hop insiders hold; null when unknown. */
  ib: share.nullable().optional(),
  /** Share (bps) wallets fed by a sniper hold; null when unknown. */
  bb: share.nullable().optional(),
  /** The launch curve's liquidity, USD; null off a curve or when the frame has no quote price. */
  lq: usd.nullable().optional(),
  /**
   * When `lq` was read off the curve (ms): a newer stat that does not carry the amount keeps it with this time.
   * Absent, the amount is as old as its own stat, `t`.
   */
  lqt: ms.optional(),
  /** Fees paid on the launch curve, USD; null without a curve or when the frame has no quote price. */
  fe: usd.nullable().optional(),
  /**
   * Each window's curve flow: [buyers, sellers, net buy USD]. Like `n`, a newer frame's set replaces the
   * whole set, and `flt` dates it: the reader sends no frame when a window rolls past its last trade, so
   * a reader ages a window by `flt`, not by `t`.
   */
  fl: z.object({ "1m": flowStats, "5m": flowStats, "1h": flowStats, "6h": flowStats, "24h": flowStats }).partial().optional(),
  /** When `fl` was counted (ms). */
  flt: ms.optional(),
});
/** `gone`: the lane had a market cap and a newer whole coin has none. Only the tab that saw both sets it. */
export type HomeLaneStat = Readonly<z.infer<typeof homeLaneStatSchema> & { gone?: true }>;

const objectId = z.string().regex(SUI_OBJECT_ID_PATTERN);
const quote = z.union([
  // Any raise number this build could grow to hold, not only the ones it holds now:
  // a reader on an older build meets numbers from a newer publisher during a
  // rolling deploy, and the whole frame used to fail the schema over one coin.
  // A number this build cannot name is resolved by the read that follows.
  z.number().int().min(0).max(255),
  z.object({ t: z.string().max(326).regex(/^[\w:<>,]+$/), s: z.string().min(1).max(32), d: z.number().int().min(0).max(18) }),
]);

/**
 * One coin of a lane: `i` its id in this lane (stable while it stays), the fields a row and a grid card
 * show, and `s` its numbers. `launch` is left out when `pool` is its curve (`homeLaneLaunchId`). `q` is the raise number of an original quote, or the quote itself for any other.
 * `cl` is the curve's stage at the read (null without a curve), `g` when it graduated, `kd` 1 when the deployer is known.
 * `r` is a raising presale's sale: [raised, target, backers, start, end] (`born` is then its opening).
 */
export const homeLaneCoinSchema = z.object({
  i: z.number().int().min(0).max(65_535),
  coin: displayPriceCoinSchema,
  sym: z.string().min(1).max(32),
  name: z.string().min(1).max(64),
  icon: z.string().max(256).regex(/^https:\/\/\S+$/).optional(),
  v: z.literal(1).optional(),
  kd: z.literal(1).optional(),
  /** The server's flame (`hot`, `HOT_GATE` on the last five minutes): 1 or 0 on every coin a read placed. */
  f: z.union([z.literal(0), z.literal(1)]).optional(),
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
  /** Whether that sale has an allowlist: 1 or 0 where the server says it. */
  al: z.union([z.literal(0), z.literal(1)]).optional(),
  q: quote,
  cl: z.enum(CURVE_STAGES).nullable(),
  s: homeLaneStatSchema,
});
export type HomeLaneCoin = Readonly<Omit<z.infer<typeof homeLaneCoinSchema>, "s"> & { s: HomeLaneStat }>;

const order = z.array(z.number().int().min(0).max(65_535)).max(APP_HOME_COLUMN_ROWS);
const windowsOrder = z.object({ "5m": order, "1h": order, "6h": order, "24h": order });
export type HomeLaneOrder = Readonly<Record<HomeWindow, readonly number[]>>;

/**
 * One `home_lane` frame. With `part` ([index, count]) it is part of a snapshot: part 0 replaces the
 * lane, carries its `order`, and the lane is whole after the last part; every part carries the
 * lane's current `seq`. Without it, it is a delta on the lane as held: `drop` removes, `add` adds (or
 * replaces), `stat` merges numbers, `order` replaces the order. Each delta's `seq` is one more than
 * the last frame's, so a gap is seen.
 */
export const homeLaneFrameSchema = z.object({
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
const laneMembership = z.object({
  coins: z.array(homeLaneCoinSchema).max(HOME_LANE_MAX_COINS),
  order: windowsOrder,
}).refine(({ coins, order }) => coins.every((coin, index) => coin.i === index) &&
  HOME_WINDOWS.every((window) => order[window].every((i) => i < coins.length) && new Set(order[window]).size === order[window].length));
export const homeLanesSnapshotSchema = z.object({
  kind: z.literal("home_lanes"),
  revision: z.number().int().positive(),
  clock_ms: ms,
  lanes: z.object({ new: laneMembership, graduating: laneMembership, graduated: laneMembership }),
});
export type HomeLanesSnapshot = Readonly<z.infer<typeof homeLanesSnapshotSchema>>;
export type HomeLaneMembership = HomeLanesSnapshot["lanes"][AppHomeColumn];
export const homeLanesSnapshotKey = (namespace: string) => `${namespace}:home-lanes:v1`;
/** The publisher's revision and digest beside the lanes key: hints processes probe its `revision`. */
export const homeLanesStateKey = (namespace: string) => `${homeLanesSnapshotKey(namespace)}:state`;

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
const raiseNumberOf = (type: string): number | undefined => coinCatalog().raise.find((coin) => coin.coinType === type)?.raiseOrder;
const quoteOf = (coin: AppHomeCoin): HomeLaneCoin["q"] =>
  raiseNumberOf(coin.quote.type) ?? { t: coin.quote.type, s: truncate(coin.quote.symbol, 32), d: coin.quote.decimals };
const curveStage = (value: string | null | undefined): CurveStage | null => CURVE_STAGES.includes(value as CurveStage) ? value as CurveStage : null;

type HomeLaneObservations = Pick<HomeLaneStat, "h" | "ht" | "hk" | "hs" | "hb" | "dv" | "rv">;

function readObservations(coin: AppHomeCoin, window: HomeWindow): HomeLaneObservations {
  const baseline = coin.holder_baseline_5m;
  const holder = coin.holder_observation ?? baseline;
  const volume = window === "24h" && coin.activity.window === window ? coin.dex_volume : undefined;
  const volumeAt = coin.dex_swaps;
  const dayUsd = coveredUsd.nullable().safeParse(volume?.usd);
  const recent = coin.volume_5m;
  return {
    h: holder ? holder.holders : coin.holders,
    ...(holder && { ht: holder.as_of_ms, hk: holder.market_checkpoint }),
    // A standalone observation does not establish continuity with a tab's older baseline.
    ...(coin.holder_observation?.holders != null && { hs: coin.holder_observation.market_checkpoint }),
    ...(baseline && { hb: [baseline.holders, baseline.holders_at_start, baseline.market_checkpoint, baseline.as_of_ms, baseline.valid_until_ms] }),
    ...(volume && volumeAt && dayUsd.success && { dv: [dayUsd.data, volume.usd_complete, volumeAt.market_checkpoint, volumeAt.to_ms] }),
    ...(recent && { rv: [recent.usd, recent.usd_complete, recent.market_checkpoint, recent.as_of_ms] }),
  };
}

/** When it graduated: a curve's first pool, or the launch of the pool a presale raised for. */
function graduatedMs(coin: AppHomeCoin): number | null | undefined {
  return coin.graduated_ms ?? (coin.presale_id !== null && coin.lifecycle === "migrated" ? coin.launched_ms : null);
}

function allowlistMark(coin: AppHomeCoin): Pick<HomeLaneCoin, "al"> {
  if (coin.allowlisted === undefined) return {};
  return { al: coin.allowlisted ? 1 : 0 };
}

/** A read row as a lane coin (`k` 0 for market figures; observations carry their own checkpoints). */
export function homeLaneCoinOf(coin: AppHomeCoin, i: number, window: HomeWindow, clockMs: number): HomeLaneCoin {
  const icon = coin.icon_url && /^https:\/\/\S+$/.test(coin.icon_url) && coin.icon_url.length <= 256 ? coin.icon_url : undefined;
  const raising = coin.lifecycle === "migrated" ? null : coin.sale;
  const graduated = graduatedMs(coin);
  return {
    i, coin: coin.coin_type, sym: truncate(coin.symbol, 32), name: truncate(coin.name, 64),
    ...(icon ? { icon } : {}), ...(coin.verified_team ? { v: 1 as const } : {}), ...(coin.known_deployer ? { kd: 1 as const } : {}), f: coin.hot ? 1 as const : 0 as const,
    dec: coin.decimals, x: truncate(coin.lifecycle, 32), venue: truncate(coin.venue, 32), tr: coin.tradable,
    born: coin.launched_ms ?? raising?.start_ms ?? null, ...(graduated ? { g: graduated } : {}),
    pool: coin.pool_key ?? null, ...(coin.launch_id && coin.pool_key !== `blast_curve:${coin.launch_id}` ? { launch: coin.launch_id } : {}), ...(coin.presale_id ? { sale: coin.presale_id } : {}),
    ...(raising ? { r: [raising.raised, raising.raise_target, Math.min(raising.participants, TALLY_MAX), raising.start_ms, raising.end_ms] } : {}),
    ...allowlistMark(coin),
    q: quoteOf(coin), cl: curveStage(coin.curve?.lifecycle),
    s: {
      // A cap the lane cannot carry (an absurd price times supply) is unknown, so the lane still parses.
      k: 0, t: coin.price_as_of_ms ?? clockMs, l: curveStage(coin.curve?.lifecycle), m: usdOrNull(coin.market_cap_usd), c: bpsOrNull(coin.change_24h_bps),
      ...readObservations(coin, window),
      p: coin.progress_bps, w: { [window]: [coin.volume_usd, null] }, ...(coin.last_trade_ms === null ? {} : { a: coin.last_trade_ms }),
    },
  };
}

/**
 * A launch from the discovery stream's New page as a New lane coin, or null when New would not list
 * it (the read's rules: a live curve with known progress, a quote Create raises other than test SUI, a
 * ticker). The stream's row has no coin decimals: Create's are taken (Home reads none for a curve).
 */
export function homeLaneLaunchOf(row: DiscoveryRow, i: number, atMs: number): HomeLaneCoin | null {
  const q = raiseNumberOf(row.quoteType);
  if (row.lifecycle !== "live" || !row.symbol || q === undefined || row.quoteType === CREATE_TEST_SUI_QUOTE_TYPE) return null;
  if (row.progressBps === null || row.progressBps >= APP_HOME_BONDING_MIN_BPS || row.createdAtMs <= atMs - HOME_NEW_SPAN_MS) return null;
  const parsed = homeLaneCoinSchema.safeParse({
    i, coin: row.coinType, sym: truncate(row.symbol, 32), name: truncate(row.name || row.symbol, 64),
    ...(row.iconUrl && /^https:\/\/\S+$/.test(row.iconUrl) && row.iconUrl.length <= 256 ? { icon: row.iconUrl } : {}),
    ...(row.verifiedTeam ? { v: 1 } : {}),
    dec: CREATE_TOKEN_DECIMALS, x: "live", venue: "blast_curve", tr: true, born: row.createdAtMs,
    pool: `blast_curve:${row.launchId}`, q, cl: "live",
    s: { k: 0, t: atMs, l: "live", m: null, c: null, h: null, p: row.progressBps, w: {} },
  });
  return parsed.success ? parsed.data : null;
}

/**
 * The lanes from app Home reads. Each coin appears once per lane and each available
 * window adds its volume. Windows without a read have empty orders.
 */
export function homeLanesOf(reads: Readonly<Partial<Record<HomeWindow, AppHome>>>, clockMs: number): HomeLanesSnapshot["lanes"] {
  const lane = (column: AppHomeColumn): HomeLaneMembership => {
    const coins: HomeLaneCoin[] = [];
    const ids = new Map<string, number>();
    const order = {} as Record<HomeWindow, number[]>;
    for (const window of HOME_WINDOWS) {
      order[window] = [];
      for (const row of reads[window]?.columns[column] ?? []) {
        let i = ids.get(row.coin_type);
        if (i === undefined) {
          i = coins.length;
          ids.set(row.coin_type, i);
          coins.push(homeLaneCoinOf(row, i, window, clockMs));
        } else {
          const known = coins[i]!;
          const s: HomeLaneStat = { ...known.s, w: { ...known.s.w, [window]: [row.volume_usd, null] } };
          coins[i] = { ...known, s: withHomeLaneObservations(s, readObservations(row, window)) };
        }
        if (!order[window].includes(i)) order[window].push(i);
      }
    }
    return { coins, order };
  };
  return { new: lane("new"), graduating: lane("graduating"), graduated: lane("graduated") };
}

const stage = (value: string | null) => CURVE_STAGES.indexOf(value as CurveStage);
const later = (a: HomeLaneStat["l"], b: HomeLaneStat["l"]) => stage(b) > stage(a) ? b : a;

/** Each window's [buys, sells] the frame counts; 24h falls back to the day window. */
export function homeLaneTradeCounts(frame: Pick<CoinStatsFrame, "windows" | "window_24h">): Partial<Record<HomeWindow, [number, number]>> {
  const n: Partial<Record<HomeWindow, [number, number]>> = {};
  for (const window of HOME_WINDOWS) {
    const each = frame.windows?.[window];
    const counted = (each?.buys == null || each.sells == null) && window === "24h" ? frame.window_24h : each;
    if (counted?.buys != null && counted.sells != null) n[window] = [Math.min(counted.buys, TALLY_MAX), Math.min(counted.sells, TALLY_MAX)];
  }
  return n;
}

/** Quote atoms (a decimal string, signed when `signed`) in USD to the cent with the frame's own quote stamp; null when unpriced. */
function quoteUsd(frame: CoinStatsFrame, atoms: string | null | undefined, signed = false): string | null {
  const negative = signed && atoms?.startsWith("-") === true;
  const cents = usdOrNull(marketCapUsd(negative ? atoms!.slice(1) : atoms ?? null, frame.quote_decimals ?? null, frame.quote_usd));
  return cents !== null && negative && Number(cents) !== 0 ? `-${cents}` : cents;
}

/** The tape's quote bought less sold, in signed quote atoms; null unless both sides are whole atoms. */
function tapeNetQuote(bought: string | null | undefined, sold: string | null | undefined): string | null {
  if (bought == null || sold == null || !/^\d+$/.test(bought) || !/^\d+$/.test(sold)) return null;
  return (BigInt(bought) - BigInt(sold)).toString();
}

/** What was bought less what was sold, each in dollars of its own trades' time, cut to the cent; null unless both are known. */
function sidesNetUsd(bought: string | null | undefined, sold: string | null | undefined): string | null {
  if (bought == null || sold == null || !unsignedDecimal.test(bought) || !unsignedDecimal.test(sold)) return null;
  const scale = Math.max(fractionDigits(bought), fractionDigits(sold));
  const net = scaledUnits(bought, scale) - scaledUnits(sold, scale);
  const cents = usdOrNull(unitsText(net < 0n ? -net : net, scale));
  return cents !== null && net < 0n && Number(cents) !== 0 ? `-${cents}` : cents;
}

/**
 * Whether the frame's own count of a window is of other trades than its buckets hold. A `1m` count starts with the
 * calendar minute, its slices 60 s back, so the two agree only while nothing traded before the minute began.
 */
function countsOtherTrades(frame: CoinStatsFrame, window: HomeTrendingWindow, buckets: HomeLaneBuckets): boolean {
  if (isCalendarMinute(frame, window)) return true;
  const held = isRolling(window) ? buckets.w[window] : undefined;
  const each = frame.windows?.[window];
  const rolled = held && rolledHomeLaneTrades(held, frame.timestamp_ms);
  return !!rolled && each?.buys != null && each.sells != null && (rolled.buys !== each.buys || rolled.sells !== each.sells);
}

/** Whether a `1m` total comes without its slices: it counts from the start of the clock's minute, so it is not the last 60 s, and none in it proves nothing. */
export function isCalendarMinute(frame: Pick<CoinStatsFrame, "windows">, window: HomeTrendingWindow): boolean {
  return window === "1m" && frame.windows?.["1m"]?.slices === undefined;
}

/** A window's net buy in dollars: of its two dollar sides once the server sends them (blast-infra#451), else of its quote. */
function netUsdOf(frame: CoinStatsFrame, each: NonNullable<NonNullable<CoinStatsFrame["windows"]>[HomeTrendingWindow]>): string | null {
  // Sent as null, a side holds a trade without a price: the quote would only guess at it.
  if (each.buy_usd !== undefined || each.sell_usd !== undefined) return sidesNetUsd(each.buy_usd, each.sell_usd);
  return quoteUsd(frame, tapeNetQuote(each.buy_quote, each.sell_quote) ?? each.net_quote_flow, true);
}

/**
 * Each window's flow the frame carries: [buyers, sellers, net buy USD]. Buyers and sellers are the launch
 * curve's. The net is what was bought less what was sold over every pool of the coin, so a graduated coin has one
 * too: in dollars of each trade's time, or from a server without those the quote (`buy_quote`, `sell_quote`, else the
 * curve's `net_quote_flow`) at its latest price. A window counted over other trades than its rolled volume is left out.
 */
function flowOf(frame: CoinStatsFrame, buckets: HomeLaneBuckets): Partial<Record<HomeTrendingWindow, [number | null, number | null, string | null]>> {
  const f: Partial<Record<HomeTrendingWindow, [number | null, number | null, string | null]>> = {};
  for (const window of HOME_TRENDING_WINDOWS) {
    const each = frame.windows?.[window];
    const sided = each?.buy_usd !== undefined || each?.sell_usd !== undefined || tapeNetQuote(each?.buy_quote, each?.sell_quote) !== null;
    if (!each || (each.buyers === undefined && each.sellers === undefined && each.net_quote_flow === undefined && !sided)) continue;
    if (countsOtherTrades(frame, window, buckets)) continue;
    const tallyOf = (value: number | null | undefined) => (value == null ? null : Math.min(value, TALLY_MAX));
    f[window] = [tallyOf(each.buyers), tallyOf(each.sellers), netUsdOf(frame, each)];
  }
  return f;
}

/** Holder health, liquidity, fees and flow, each only when the frame carries its block. */
function traderStatsOf(frame: CoinStatsFrame, buckets: HomeLaneBuckets): Pick<HomeLaneStat, "t10" | "sn" | "ib" | "bb" | "lq" | "lqt" | "fe" | "fl" | "flt"> {
  const health = frame.health;
  const fl = flowOf(frame, buckets);
  return {
    ...(health && health.top10_bps !== undefined ? { t10: health.top10_bps } : {}),
    ...(health && health.sniper_bps !== undefined ? { sn: health.sniper_bps } : {}),
    ...(health && health.insider_bps !== undefined ? { ib: health.insider_bps } : {}),
    ...(health && health.bundled_bps !== undefined ? { bb: health.bundled_bps } : {}),
    ...(health && health.fees_quote !== undefined ? { fe: quoteUsd(frame, health.fees_quote) } : {}),
    ...(frame.liquidity_quote !== undefined ? { lq: quoteUsd(frame, frame.liquidity_quote), lqt: frame.timestamp_ms } : {}),
    ...(Object.keys(fl).length ? { fl, flt: frame.timestamp_ms } : {}),
  };
}

/** The short windows hints rolls with the clock between frames, from the frame's `minutes` and `slices`. */
export const HOME_ROLLING_WINDOWS = ["1m", "5m"] as const;
export type HomeRollingWindow = (typeof HOME_ROLLING_WINDOWS)[number];
const ROLLING_MS: Readonly<Record<HomeRollingWindow, number>> = { "1m": 60_000, "5m": 300_000 };
/** One bucket with a trade: the last ms it counts in its window, its USD (null when a trade in it has no price), and its buys and sells when the frame counts both. */
export type HomeLaneBucket = readonly [until: number, usd: string | null] | readonly [until: number, usd: string | null, buys: number, sells: number];
/** A coin's buckets from its newest `coin_stats` (`k`, `t`): per rolling window, empty when it has no trade. */
export type HomeLaneBuckets = Readonly<{ k: number; t: number; w: Readonly<Partial<Record<HomeRollingWindow, readonly HomeLaneBucket[]>>> }>;
type BucketSums = Readonly<{ volume_usd?: string | null; unpriced?: number | null; buys?: number | null; sells?: number | null }>;
const unsignedDecimal = /^[0-9]+(?:\.[0-9]+)?$/;

/**
 * The frame's buckets (blast-infra docs/api.md `coin_stats`). A `5m` minute counts through `minute_ms + 300000`
 * and a `1m` slice while `slice_ms + 60000` is after the clock. A frame without the list (an older indexer) holds
 * the window's total in one bucket through the end the docs give a quiet window: its minute `m` plus the length.
 * A window that counts no trade has none; one that says nothing of its trades is left out, as is a calendar minute.
 */
export function homeLaneBucketsOf(frame: CoinStatsFrame): HomeLaneBuckets {
  const w: Partial<Record<HomeRollingWindow, HomeLaneBucket[]>> = {};
  const traded = (trades: number | null | undefined) => trades == null || trades > 0;
  // A server between the two forms sent the priced part of a total beside `unpriced`: no total either.
  const bucketOf = (until: number, sums: BucketSums): HomeLaneBucket => {
    const usd = !sums.unpriced && sums.volume_usd != null && unsignedDecimal.test(sums.volume_usd) ? sums.volume_usd : null;
    return sums.buys == null || sums.sells == null ? [until, usd] : [until, usd, sums.buys, sums.sells];
  };
  for (const window of HOME_ROLLING_WINDOWS) {
    const each = frame.windows?.[window];
    if (!each || isCalendarMinute(frame, window)) continue;
    const listed = window === "5m"
      ? each.minutes?.map((minute) => ({ until: minute.minute_ms + ROLLING_MS["5m"], ...minute }))
      : each.slices?.map((slice) => ({ until: slice.slice_ms + ROLLING_MS["1m"] - 1, ...slice }));
    if (listed) {
      w[window] = listed.filter((bucket) => traded(bucket.trades)).map((bucket) => bucketOf(bucket.until, bucket));
    } else if (each.trades === 0) {
      w[window] = [];
    } else if (each.trades != null || each.volume_usd != null) {
      const minute = frame.timestamp_ms - (frame.timestamp_ms % 60_000);
      w[window] = traded(each.trades) ? [bucketOf(minute + ROLLING_MS[window], each)] : [];
    }
  }
  return { k: frame.checkpoint, t: frame.timestamp_ms, w };
}

/**
 * Each rolling window at `nowMs`: the USD of the buckets still in it, cut to the cent after an exact sum ("0" once
 * none is left; null while one of them has no price), and its last bucket's `until` (none for a window without one).
 */
function rolledVolumes(buckets: HomeLaneBuckets, nowMs: number): Partial<Record<HomeRollingWindow, Readonly<{ usd: string | null; until?: number }>>> {
  const out: Partial<Record<HomeRollingWindow, { usd: string | null; until?: number }>> = {};
  for (const window of HOME_ROLLING_WINDOWS) {
    const all = buckets.w[window];
    if (!all) continue;
    const usd = rolledHomeLaneVolume(all, nowMs);
    out[window] = all.length ? { usd, until: Math.max(...all.map(([until]) => until)) } : { usd };
  }
  return out;
}

/**
 * One rolling window's USD at `nowMs` from its buckets: the exact sum of those still in it, cut to the cent; "0"
 * once none is left (no trade in the window); null while one left holds a trade without a price, never a part of the sum.
 */
export function rolledHomeLaneVolume(buckets: readonly HomeLaneBucket[], nowMs: number): string | null {
  const left = buckets.filter(([until]) => until >= nowMs);
  const priced = left.flatMap(([, usd]) => (usd === null ? [] : [usd]));
  if (left.length === 0) return "0";
  return priced.length === left.length ? usdOrNull(decimalSum(priced)) : null;
}

/** The buys and sells of the same buckets `rolledHomeLaneVolume` sums; null when one of them does not say. */
export function rolledHomeLaneTrades(buckets: readonly HomeLaneBucket[], nowMs: number): Readonly<{ buys: number; sells: number }> | null {
  let buys = 0, sells = 0;
  for (const [until, , bought, sold] of buckets) {
    if (until < nowMs) continue;
    if (bought === undefined || sold === undefined) return null;
    buys += bought;
    sells += sold;
  }
  return { buys, sells };
}

/**
 * What those buckets bought less what they sold, in dollars to the cent. Null when one of them does not say: it holds a
 * trade without a price, or both buys and sells, whose dollars come as one sum.
 */
export function rolledHomeLaneNet(buckets: readonly HomeLaneBucket[], nowMs: number): string | null {
  const bought: string[] = [], sold: string[] = [];
  for (const [until, usd, buys, sells] of buckets) {
    if (until < nowMs) continue;
    if (usd === null || buys === undefined || sells === undefined || (buys > 0 && sells > 0)) return null;
    (sells > 0 ? sold : bought).push(usd);
  }
  return sidesNetUsd(decimalSum(bought), decimalSum(sold));
}

/** The exact sum of unsigned decimal strings. */
function decimalSum(values: readonly string[]): string {
  const scale = Math.max(0, ...values.map(fractionDigits));
  return unitsText(values.reduce((total, value) => total + scaledUnits(value, scale), 0n), scale);
}

const fractionDigits = (value: string) => value.split(".")[1]?.length ?? 0;

/** An unsigned decimal as whole units of 10^-`scale`. */
function scaledUnits(value: string, scale: number): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(`${whole}${fraction.padEnd(scale, "0")}`);
}

/** Whole units of 10^-`scale` as a decimal. */
function unitsText(units: bigint, scale: number): string {
  const digits = units.toString().padStart(scale + 1, "0");
  return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
}

/**
 * The stat with each rolling window it owns rolled to `nowMs`. It owns a window when its `wu` is the buckets' own:
 * a window another source set (a read, an older frame) is left alone. The same stat when nothing moves.
 */
export function rollHomeLaneStat(stat: HomeLaneStat, buckets: HomeLaneBuckets, nowMs: number): HomeLaneStat {
  let w: HomeLaneStat["w"] | undefined;
  for (const [window, rolled] of Object.entries(rolledVolumes(buckets, nowMs)) as [HomeRollingWindow, { usd: string | null; until?: number }][]) {
    const held = stat.w[window];
    if (rolled.until === undefined || stat.wu?.[window] !== rolled.until || held?.[0] === rolled.usd) continue;
    w = { ...(w ?? stat.w), [window]: [rolled.usd, held?.[1] ?? null] };
  }
  return w ? { ...stat, w } : stat;
}

/** When a bucket next leaves its window after `nowMs`; undefined when none is left to leave. */
export function homeLaneRollAt(buckets: HomeLaneBuckets, nowMs: number): number | undefined {
  let next: number | undefined;
  for (const window of HOME_ROLLING_WINDOWS) {
    for (const [until] of buckets.w[window] ?? []) if (until >= nowMs && (next === undefined || until + 1 < next)) next = until + 1;
  }
  return next;
}

/**
 * A `coin_stats` frame as lane numbers, its rolling windows as of the frame's own time. A caller that also
 * keeps the frame's buckets passes the ones it read, so a frame's lists are parsed once.
 */
export function homeLaneStatOf(frame: CoinStatsFrame, buckets: HomeLaneBuckets = homeLaneBucketsOf(frame)): HomeLaneStat {
  const w: Partial<Record<HomeWindow | HomeRollingWindow, [string | null, number | null]>> = {};
  for (const window of HOME_WINDOWS) {
    const each = frame.windows?.[window];
    if (each) w[window] = [usdOrNull(each.volume_usd), bpsOrNull(each.change_bps)];
  }
  const wu: Partial<Record<HomeRollingWindow, number>> = {};
  for (const [window, rolled] of Object.entries(rolledVolumes(buckets, frame.timestamp_ms)) as [HomeRollingWindow, { usd: string | null; until?: number }][]) {
    w[window] = [rolled.usd, bpsOrNull(frame.windows?.[window]?.change_bps)];
    if (rolled.until !== undefined) wu[window] = rolled.until;
  }
  const holders = frame.health?.holders ?? frame.holders ?? null;
  const hasHolderObservation = holders !== null || frame.holders_unavailable === true;
  const volume = frame.volume_24h;
  const dayUsd = coveredUsd.nullable().safeParse(volume?.usd);
  const recentUsd = coveredUsd.nullable().safeParse(frame.volume_5m?.usd);
  const n = homeLaneTradeCounts(frame);
  const dev = frame.health;
  const hasDev = dev?.dev_bps !== undefined || dev?.dev_sold !== undefined;
  return {
    k: frame.checkpoint, t: frame.timestamp_ms, l: curveStage(frame.lifecycle), m: usdOrNull(frame.market?.market_cap_usd),
    c: bpsOrNull(frameDayChange(frame)), h: holders, p: frame.progress_bps ?? null, w,
    ...(hasHolderObservation ? { ht: frame.timestamp_ms, hk: frame.checkpoint } : {}),
    ...(frame.holders_since_checkpoint === undefined ? {} : { hs: frame.holders_since_checkpoint }),
    ...(dayUsd.success ? { dv: [dayUsd.data, volume?.usd_complete ?? false, frame.checkpoint, frame.timestamp_ms] } : {}),
    ...(recentUsd.success ? { rv: [recentUsd.data, frame.volume_5m?.usd_complete ?? false, frame.checkpoint, frame.timestamp_ms] } : {}),
    ...(Object.keys(n).length ? { n, nt: frame.timestamp_ms } : {}),
    ...(hasDev ? { dw: [dev?.dev_bps ?? null, dev?.dev_sold ?? null] } : {}),
    ...(Object.keys(wu).length ? { wu } : {}),
    ...traderStatsOf(frame, buckets),
  };
}

/** A stream decimal cut to the cent (the rows show no finer), or null when negative or invalid. */
function usdOrNull(value: string | null | undefined): string | null {
  const parts = value?.match(/^([0-9]+)(?:\.([0-9]+))?$/);
  if (!parts) return null;
  const whole = parts[1]!.replace(/^0+(?=[0-9])/, "");
  const cents = parts[2]?.slice(0, 2);
  const cut = cents ? `${whole}.${cents}` : whole;
  return usd.safeParse(cut).success ? cut : null;
}

/** A move in bps as a whole number, or null when missing, not an integer, or past ±1e9. */
export function bpsOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && bps.safeParse(parsed).success ? parsed : null;
}

/** Price, holder data, and rolling volume can be observed at different checkpoints. */
export function withHomeLaneObservations(stat: HomeLaneStat, other: HomeLaneObservations): HomeLaneStat {
  const otherHolderIsNewer = other.ht !== undefined && (stat.ht === undefined ||
    (other.hk ?? 0) > (stat.hk ?? 0) || ((other.hk ?? 0) === (stat.hk ?? 0) && other.ht > stat.ht));
  const holder = otherHolderIsNewer || (stat.h === null && stat.ht === undefined) ? other : stat;
  const day = newestVolumeObservation(stat.dv, other.dv);
  const recent = newestVolumeObservation(stat.rv, other.rv);
  // An indexed refresh may catch up to a reinstalled stream snapshot without carrying its fence.
  const otherFence = holder === stat ? other.hs : stat.hs;
  const since = holder.h !== null && otherFence !== undefined && otherFence <= (holder.hk ?? -1) && otherFence > (holder.hs ?? -1)
    ? otherFence : holder.hs;
  const candidate = newestHolderBaseline(stat.hb, other.hb);
  const baseline = candidate && holder.h !== null && (since ?? 0) <= candidate[2] ? candidate : undefined;
  if (holder === stat && day === stat.dv && recent === stat.rv && since === stat.hs && baseline === stat.hb) return stat;
  return { ...stat, h: holder.h, ht: holder.ht, hk: holder.hk, hs: since, hb: baseline, dv: day, rv: recent };
}

function newestVolumeObservation(a: HomeLaneStat["dv"], b: HomeLaneStat["dv"]): HomeLaneStat["dv"] {
  return b && (!a || (b[2] >= a[2] && b[3] >= a[3] && (b[2] > a[2] || b[3] > a[3]))) ? b : a;
}

function newestHolderBaseline(a: HomeLaneStat["hb"], b: HomeLaneStat["hb"]): HomeLaneStat["hb"] {
  return b && (!a || b[2] > a[2] || (b[2] === a[2] && b[3] > a[3])) ? b : a;
}

/** Whether `next` is older than the held numbers, so a merge keeps `current`'s windows and takes only its dated observations. */
export function isOlderHomeLaneStat(current: HomeLaneStat, next: HomeLaneStat): boolean {
  return current.k > next.k || (current.k === next.k && current.t > next.t);
}

/**
 * The newer of two numbers for one coin: the newest checkpoint wins; a frame without holders or
 * progress keeps the last known, a curve never goes back a stage, and a window it lacks stays.
 */
export function mergeHomeLaneStat(current: HomeLaneStat | undefined, next: HomeLaneStat): HomeLaneStat {
  if (!current) return ringed(next);
  if (isOlderHomeLaneStat(current, next)) {
    const kept = withHomeLaneObservations(current, next);
    // A read's price time can move backwards as a real price replaces the clock fallback.
    if (!current.k && !next.k && current.l === "live" && next.l === "live" && next.n && (next.nt ?? -1) > (current.nt ?? -1)) {
      return ringed({ ...kept, n: next.n, nt: next.nt });
    }
    return ringed(kept);
  }
  const l = later(current.l, next.l);
  const { w, wu } = mergedWindows(current, next);
  // A curve snapshot dates the counts independently of the market checkpoint.
  const counted = next.n && (!current.n || (next.nt ?? -1) >= (current.nt ?? -1)) ? next : current;
  const newer = { ...withHomeLaneObservations(next, current) };
  delete newer.wu;
  delete newer.gone;
  return {
    ...newer,
    ...(Object.keys(wu).length ? { wu } : {}),
    dv: newestVolumeObservation(current.dv, next.dv),
    rv: newestVolumeObservation(current.rv, next.rv),
    l,
    p: fullRing(l) ? 10_000 : next.p ?? current.p,
    c: next.w["24h"] ? next.c : next.c ?? current.c,
    ...capOf(current, next),
    w,
    ...lastTrade(current.a, next.a),
    ...(counted.n ? { n: counted.n, nt: counted.nt } : {}),
    // No sale flag means the launcher is not the Dev any more, so the pair before it is not the Dev's.
    ...(next.dw?.[1] === null ? { dw: next.dw }
      : next.dw || current.dw ? { dw: [next.dw?.[0] ?? current.dw?.[0] ?? null, next.dw?.[1] ?? current.dw?.[1] ?? null] } : {}),
    ...latestTraderStats(current, next),
  };
}

/** The newer cap. A stat without one keeps the last known, unless the server took it back. */
function capOf(current: HomeLaneStat, next: HomeLaneStat): Pick<HomeLaneStat, "m" | "gone"> {
  if (next.gone || (next.m === null && current.gone)) return { m: null, gone: true };
  return { m: next.m ?? current.m };
}

/** A coin sent whole replaces the one the tab held, and a figure it lacks is unknown now. */
function replacedCoin(held: HomeLaneCoin | undefined, coin: HomeLaneCoin): HomeLaneCoin {
  const known = held?.coin === coin.coin && held.pool === coin.pool && (held.s.m !== null || held.s.gone);
  return known && coin.s.k !== 0 && coin.s.m === null ? { ...coin, s: { ...coin.s, gone: true } } : coin;
}

const isRolling = (window: string): window is HomeRollingWindow => (HOME_ROLLING_WINDOWS as readonly string[]).includes(window);

/**
 * Each window of the newer stat over the held one: a window it lacks stays, and one it has is taken whole. The
 * server's stats are complete, so a volume or a move that is null there is unknown now, and the older figure must not
 * stand under the newer time. A window without a `wu` ends the roll.
 */
function mergedWindows(current: HomeLaneStat, next: HomeLaneStat): Pick<HomeLaneStat, "w"> & Readonly<{ wu: NonNullable<HomeLaneStat["wu"]> }> {
  const w: Partial<Record<HomeWindow | HomeRollingWindow, [string | null, number | null]>> = { ...current.w };
  const wu: Partial<Record<HomeRollingWindow, number>> = { ...current.wu };
  for (const window of HOME_TRENDING_WINDOWS) {
    const sent = next.w[window];
    if (!sent) continue;
    w[window] = sent;
    if (!isRolling(window)) continue;
    const until = next.wu?.[window];
    if (until === undefined) delete wu[window];
    else wu[window] = until;
  }
  return { w, wu };
}

const TRADER_KEYS = ["t10", "sn", "ib", "bb", "lq", "lqt", "fe", "fl", "flt"] as const;
type TraderKey = (typeof TRADER_KEYS)[number];

/** Each trader stat from the newer frame when it carries one, else the last known. */
function latestTraderStats(current: HomeLaneStat, next: HomeLaneStat): Pick<HomeLaneStat, TraderKey> {
  const out: Partial<Record<TraderKey, unknown>> = {};
  for (const key of TRADER_KEYS) {
    const value = next[key] !== undefined ? next[key] : current[key];
    if (value !== undefined) out[key] = value;
  }
  // An amount or a flow its stat did not date is dated here, before a later stat moves `t` past it.
  for (const [key, time] of [["lq", "lqt"], ["fl", "flt"]] as const) {
    const read = next[key] !== undefined ? next : current;
    if (read[key] !== undefined) out[time] = read[time] ?? read.t;
  }
  return out as Pick<HomeLaneStat, TraderKey>;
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
 * migrated fill the ring). A stage it does not name, or one already reached, leaves the stat as it was.
 * The stage alone moves: `k` and `t` date the market figures, so a stage frame must not claim a
 * checkpoint the figures were not observed at (the next `coin_stats` for it would then read as old).
 */
export function advanceHomeLaneStat(current: HomeLaneStat, lifecycle: string | null | undefined): HomeLaneStat {
  const reported = curveStage(lifecycle);
  if (!reported) return current;
  const l = later(current.l, reported);
  return l === current.l ? current : ringed({ ...current, l });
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
  return frameHomeLane(lane, seq, body, maxBytes).map((frame) => encodeLaneFrame(frame));
}

export type HomeLaneFormat = "legacy" | "current" | "holderBaseline" | "recentVolume" | "rowStats" | "traderStats";
export type HomeLaneFrames = Readonly<Record<HomeLaneFormat, readonly Uint8Array[]>>;

/** Socket formats share sequence numbers and snapshot part boundaries. */
export function encodeHomeLaneVariants(lane: AppHomeColumn, seq: number, body: HomeLaneBody): HomeLaneFrames {
  const frames = frameHomeLane(lane, seq, body, HOME_LANE_MAX_FRAME_BYTES);
  const traderStats = frames.map(encodeLaneFrame);
  // `rowStats` and every older format are built from frames without the trader stats and the rolling windows.
  const rows = frames.map((frame) => withLaneStats(frame, (stat) => withoutTraderStats(withoutRollingWindows(stat))));
  const rowStats = rows.map((frame, index) => TRADER_KEYS.some((key) => hasLaneField(frames[index]!, key)) || hasRollingWindows(frames[index]!)
    ? encodeLaneFrame(frame) : traderStats[index]!);
  // Every format before `rowStats` is built from frames without the row-stats fields.
  const older = rows.map((frame) => withoutFlame(withLaneStats(frame, withoutRowStats)));
  const recentVolume = rows.map((frame, index) => hasLaneField(frame, "n") || hasLaneField(frame, "nt") || hasLaneField(frame, "dw") || frame.add?.some((coin) => coin.f !== undefined)
    ? encodeLaneFrame(older[index]!) : rowStats[index]!);
  const holderBaseline = older.map((frame, index) => hasLaneField(frame, "rv")
    ? encodeLaneFrame(withLaneStats(frame, withoutRecentVolume)) : recentVolume[index]!);
  return {
    traderStats, rowStats, recentVolume, holderBaseline,
    current: older.map((frame, index) => hasLaneField(frame, "hb")
      ? encodeLaneFrame(withLaneStats(frame, withoutHolderBaselineAndRecentVolume)) : holderBaseline[index]!),
    legacy: older.map((frame) => encodeLaneFrame(withLaneStats(frame, withoutLaneMetrics))),
  };
}

/**
 * Clients before `traderStats` never read a `1m` volume or a `wu`: their schema strips both (a plain
 * `z.object`). Leaving them out keeps those frames small, and byte-identical to `traderStats` when a
 * frame has neither, so it is encoded once.
 */
function withoutRollingWindows(stat: HomeLaneStat): HomeLaneStat {
  if (stat.wu === undefined && stat.w["1m"] === undefined) return stat;
  const compatible = { ...stat, w: { ...stat.w } };
  delete compatible.wu;
  delete compatible.w["1m"];
  return compatible;
}

function hasRollingWindows(frame: WireLaneFrame): boolean {
  const rolling = (stat: HomeLaneStat) => stat.wu !== undefined || stat.w["1m"] !== undefined;
  return frame.add?.some((coin) => rolling(coin.s)) === true || frame.stat?.some(rolling) === true;
}

function hasLaneField(frame: WireLaneFrame, field: "hb" | "rv" | "n" | "nt" | "dw" | TraderKey): boolean {
  return frame.add?.some((coin) => coin.s[field] !== undefined) === true ||
    frame.stat?.some((stat) => stat[field] !== undefined) === true;
}

/** Formats before `rowStats` know no flame on a coin. */
function withoutFlame(frame: WireLaneFrame): WireLaneFrame {
  return frame.add ? { ...frame, add: frame.add.map((coin) => {
    const { f, ...older } = coin;
    return f === undefined ? coin : older;
  }) } : frame;
}

function withLaneStats(frame: WireLaneFrame, project: (stat: HomeLaneStat) => HomeLaneStat): WireLaneFrame {
  return {
    ...frame,
    ...(frame.add && { add: frame.add.map((coin) => ({ ...coin, s: project(coin.s) })) }),
    ...(frame.stat && { stat: frame.stat.map((stat) => ({ ...project(stat), i: stat.i })) }),
  };
}

function withoutTraderStats(stat: HomeLaneStat): HomeLaneStat {
  if (!TRADER_KEYS.some((key) => stat[key] !== undefined)) return stat;
  const compatible: Partial<Record<keyof HomeLaneStat, unknown>> = { ...stat };
  for (const key of TRADER_KEYS) delete compatible[key];
  return compatible as HomeLaneStat;
}

function withoutRowStats(stat: HomeLaneStat): HomeLaneStat {
  const { n, nt, dw, ...compatible } = stat;
  return n === undefined && nt === undefined && dw === undefined ? stat : compatible;
}

function withoutRecentVolume(stat: HomeLaneStat): HomeLaneStat {
  const { rv, ...compatible } = withoutRowStats(stat);
  return rv === undefined ? withoutRowStats(stat) : compatible;
}

function withoutHolderBaselineAndRecentVolume(stat: HomeLaneStat): HomeLaneStat {
  const baseline = withoutRecentVolume(stat);
  const { hb, ...compatible } = baseline;
  return hb === undefined ? baseline : compatible;
}

function withoutLaneMetrics(stat: HomeLaneStat): HomeLaneStat {
  const { ht, hk, hs, hb, dv, rv, n, nt, dw, ...legacy } = stat;
  return ht === undefined && hk === undefined && hs === undefined && hb === undefined && dv === undefined && rv === undefined && n === undefined && nt === undefined && dw === undefined ? stat : legacy;
}

type WireLaneFrame = Omit<HomeLaneFrame, "order"> & Readonly<{ order?: HomeLaneOrder }>;

function encodeLaneFrame(frame: WireLaneFrame): Uint8Array {
  return encoder.encode(homeLaneEvent(JSON.stringify(frame)));
}

function frameHomeLane(lane: AppHomeColumn, seq: number, body: HomeLaneBody, maxBytes: number): readonly WireLaneFrame[] {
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
  const frameOf = (draft: Draft, index: number, count: number): WireLaneFrame => ({
    lane, seq: body.whole ? seq : seq + index,
    ...(body.whole ? { part: [index, count] } : {}),
    ...(draft.add.length ? { add: draft.add } : {}),
    ...(draft.stat.length ? { stat: draft.stat } : {}),
    ...(draft.drop.length ? { drop: draft.drop } : {}),
    ...(draft.head && body.order ? { order: body.order } : {}),
  });
  // Room for the part numbers a later count may widen.
  const size = (draft: Draft) => encodeLaneFrame(frameOf(draft, 999, 999)).byteLength;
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
  return drafts.map((draft, index) => frameOf(draft, index, drafts.length));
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
  for (const coin of frame.add ?? []) coins.set(coin.i, replacedCoin(coins.get(coin.i), coin));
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
