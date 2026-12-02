import { normalizeStructTag } from "@mysten/sui/utils";

import { APP_HOME_COLUMN_ROWS, APP_HOME_COLUMNS, APP_HOME_PROGRESS_CUT_BPS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { MarketStreamState } from "#web/components/launchpad/market-stream-hub.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, CREATE_TOKEN_DECIMALS, createQuoteOf } from "@blast/core/modules/social/contracts/create.ts";

/**
 * The most pools the app Home streams at once: the rows in view. It equals
 * `MARKET_STREAM_BUDGET.maxPoolsPerClient` (24), the hub's ceiling.
 */
export const APP_HOME_LIVE_POOLS = 24;

/** A pool-set change waits this long plus up to `POOL_SET_JITTER_MS`, so a launch does not make every tab send `set` at once. */
export const POOL_SET_DELAY_MS = 1_500;
export const POOL_SET_JITTER_MS = 1_000;

/** A row's live price line gains a point at most this often: each redraw restyles the page. */
export const TRAIL_STEP_MS = 10_000;
const TRAIL_POINTS = 60;

/** A coin's numbers from its newest `coin_stats` frame (and lifecycle frames), keyed by its normalized type. */
export type LiveStat = Readonly<{
  checkpoint: number;
  /** The frame's checkpoint time: newer than a read or price observed before it. */
  atMs: number;
  lifecycle: string | null;
  marketCapUsd: string | null;
  /** The market cap's 24 h move, in basis points. */
  changeBps: number | null;
  holders: number | null;
  progressBps: number | null;
  /** Per-window volume and change (blast-infra 1a); empty from an older relay. */
  windows: Readonly<Partial<Record<HomeWindow, Readonly<{ volumeUsd: string | null; changeBps: number | null }>>>>;
}>;

export type LiveStats = ReadonlyMap<string, LiveStat>;

/** A coin type as the stream names it, so a read's row and a frame's coin meet. */
export function statKey(coinType: string): string {
  try {
    return normalizeStructTag(coinType);
  } catch {
    return coinType;
  }
}

const LIFECYCLES = ["opening_round", "live", "migration_ready", "migrated"] as const;
const stage = (lifecycle: string | null | undefined) => LIFECYCLES.indexOf(lifecycle as (typeof LIFECYCLES)[number]);
const later = (a: string | null, b: string | null) => stage(b) > stage(a) ? b : a;
const bps = (value: string | null | undefined) => value == null ? null : Number(value);

function windowsOf(frame: CoinStatsFrame): LiveStat["windows"] {
  const windows: Partial<Record<HomeWindow, { volumeUsd: string | null; changeBps: number | null }>> = {};
  for (const window of ["5m", "1h", "6h", "24h"] as const) {
    const flow = frame.windows?.[window];
    if (flow) windows[window] = { volumeUsd: flow.volume_usd ?? null, changeBps: bps(flow.change_bps) };
  }
  return windows;
}

/**
 * The newer of what is known and a `coin_stats` frame. The newest checkpoint wins; a frame without
 * holders keeps the last known count, and a lifecycle never goes back (a lifecycle frame may have moved it on).
 */
export function mergeStat(current: LiveStat | undefined, frame: CoinStatsFrame): LiveStat {
  if (current && current.checkpoint > frame.checkpoint) return current;
  return {
    checkpoint: frame.checkpoint,
    atMs: frame.timestamp_ms,
    lifecycle: later(current?.lifecycle ?? null, frame.lifecycle ?? null),
    marketCapUsd: frame.market?.market_cap_usd ?? null,
    changeBps: bps(frame.market?.change_24h_bps),
    holders: frame.holders ?? current?.holders ?? null,
    progressBps: frame.progress_bps ?? current?.progressBps ?? null,
    windows: windowsOf(frame),
  };
}

/**
 * A curve's `lifecycle` frame: the curve moved to its next stage (live, ready to migrate, migrated).
 * The frame names no stage, so the next one after the last known is taken; `known` is the read's.
 */
export function advanceLifecycle(current: LiveStat | undefined, known: string | null, checkpoint: number, atMs: number): LiveStat {
  const from = later(known, current?.lifecycle ?? null);
  const next = LIFECYCLES[Math.min(stage(from) + 1, LIFECYCLES.length - 1)] ?? null;
  const base = current ?? { checkpoint, atMs, lifecycle: null, marketCapUsd: null, changeBps: null, holders: null, progressBps: null, windows: {} };
  return { ...base, lifecycle: next, ...(next === "migration_ready" || next === "migrated" ? { progressBps: 10_000 } : {}) };
}

type Stage = Readonly<{ lifecycle: string | null; progressBps: number | null }>;

/** The column a coin just arrived in: Graduating when its curve crosses 40 %, Graduated when it migrates. */
export function statArrival(before: Stage, after: Stage): "graduating" | "graduated" | null {
  if (after.lifecycle === "migrated") return before.lifecycle === "migrated" ? null : "graduated";
  const crossed = (stage: Stage) => (stage.progressBps ?? 0) >= APP_HOME_PROGRESS_CUT_BPS || stage.lifecycle === "migration_ready";
  return crossed(after) && !crossed(before) ? "graduating" : null;
}

/** What the read says about a row's curve, before any live frame. */
export function readStage(coin: AppHomeCoin): Stage {
  return { lifecycle: coin.curve?.lifecycle ?? (coin.lifecycle === "migrated" ? "migrated" : null), progressBps: coin.progress_bps };
}

/**
 * A launch from the stream's New page as a Home row, or null when New would not list it (Home's read
 * rules: a live curve under the cut, a quote Create raises other than test SUI, a ticker). Its numbers
 * come from `coin_stats` once the curve streams; until then it shows its progress and age.
 */
export function launchRowOf(row: DiscoveryRow, window: HomeWindow, nowMs: number): AppHomeCoin | null {
  const quote = createQuoteOf(row.quoteType);
  if (row.lifecycle !== "live" || !row.symbol || !quote || quote.quote_type === CREATE_TEST_SUI_QUOTE_TYPE) return null;
  if (row.progressBps === null || row.progressBps >= APP_HOME_PROGRESS_CUT_BPS) return null;
  const empty = { participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null, preview: [] };
  return {
    presale_id: null, coin_type: row.coinType, symbol: row.symbol, name: row.name ?? row.symbol, icon_url: row.iconUrl,
    ...(row.verifiedTeam ? { verified_team: true } : {}),
    // The stream's row has no coin decimals; nothing on Home reads them for a curve (the curve sheet reads its launch).
    decimals: CREATE_TOKEN_DECIMALS,
    lifecycle: "live", venue: "blast_curve", tradable: true, opened_ms: row.createdAtMs, launched_ms: row.createdAtMs, launch_id: row.launchId,
    curve: { lifecycle: "live", progress_bps: row.progressBps, quote_remaining: row.quoteRemaining },
    graduated_ms: null,
    quote: { type: quote.quote_type, symbol: quote.symbol, decimals: quote.decimals },
    price_usd: null, price_as_of_ms: null, change_24h_bps: null, spark: [], holders: null, holders_as_of_ms: null, fdv_usd: null,
    activity: { scope: "pool", window, from_ms: nowMs, to_ms: nowMs, ...empty },
    discussion: { posts: 0 }, rank: { score: 0, why: "new" }, sale: null, top_holders: { holders: [], share_bps: null },
    market_cap_usd: null, volume_usd: "0.00", last_trade_ms: null, progress_bps: row.progressBps, known_deployer: false,
    links: { x: null, telegram: null, website: null }, pool_key: `blast_curve:${row.launchId}`,
  };
}

/** A curve row that migrated: it trades on its DEX now (the ⚡ opens Swap), and its ring is full. */
function graduatedRow(coin: AppHomeCoin): AppHomeCoin {
  return { ...coin, lifecycle: "migrated", tradable: true, curve: coin.curve ? { ...coin.curve, lifecycle: "migrated", progress_bps: 10_000 } : coin.curve, progress_bps: 10_000 };
}

export type Board = Readonly<Record<AppHomeColumn, readonly AppHomeCoin[]>>;

/**
 * The columns as shown: the read's, with each curve moved where its live stats put it. New takes the
 * stream's launches first (newest first); a curve that crosses 40 % joins Graduating, which stays in
 * order of live progress; a curve that migrates joins the top of Graduated. At most 20 each.
 */
export function liveBoard(read: Board, launches: readonly AppHomeCoin[], stats: LiveStats): Board {
  const seen = new Set<string>();
  const out: Record<AppHomeColumn, AppHomeCoin[]> = { new: [], graduating: [], graduated: [] };
  const movedIn: AppHomeCoin[] = [];
  const place = (coin: AppHomeCoin, from: AppHomeColumn) => {
    const key = statKey(coin.coin_type);
    if (seen.has(key)) return;
    seen.add(key);
    const stat = stats.get(key);
    if (from !== "graduated" && stat?.lifecycle === "migrated") return void movedIn.push(graduatedRow(coin));
    const crossed = from === "new" && ((stat?.progressBps ?? 0) >= APP_HOME_PROGRESS_CUT_BPS || stat?.lifecycle === "migration_ready");
    out[crossed ? "graduating" : from].push(coin);
  };
  for (const coin of launches) place(coin, "new");
  for (const column of APP_HOME_COLUMNS) for (const coin of read[column]) place(coin, column);
  const progress = (coin: AppHomeCoin) => stats.get(statKey(coin.coin_type))?.progressBps ?? coin.progress_bps ?? 0;
  return {
    new: out.new.slice(0, APP_HOME_COLUMN_ROWS),
    graduating: out.graduating.toSorted((a, b) => progress(b) - progress(a)).slice(0, APP_HOME_COLUMN_ROWS),
    graduated: [...movedIn, ...out.graduated].slice(0, APP_HOME_COLUMN_ROWS),
  };
}

/** The pool whose stream carries a row's `coin_stats`: the read's, else its curve while it fills. */
export function rowPool(coin: AppHomeCoin): string | null {
  if (coin.pool_key) return coin.pool_key;
  return coin.launch_id && coin.curve && coin.curve.lifecycle !== "migrated" ? `blast_curve:${coin.launch_id}` : null;
}

/**
 * The pools to stream: the rows in view (`inView` holds their stat keys), in board order,
 * at most `APP_HOME_LIVE_POOLS`, so every row a reader sees has moving numbers.
 */
export function viewedPools(board: Board, inView: ReadonlySet<string>): readonly string[] {
  const pools = new Set<string>();
  for (const lane of APP_HOME_COLUMNS) for (const coin of board[lane]) {
    if (!inView.has(statKey(coin.coin_type))) continue;
    const pool = rowPool(coin);
    if (pool) pools.add(pool);
  }
  return [...pools].slice(0, APP_HOME_LIVE_POOLS).toSorted();
}

/**
 * A lane held still under the reader's pointer or finger: the rows keep the order shown when the hold
 * began, each with its newest data; a coin that arrived since waits (`queued`) until the hold ends.
 */
export function heldLane(shown: readonly AppHomeCoin[], current: readonly AppHomeCoin[]): Readonly<{ rows: readonly AppHomeCoin[]; queued: number }> {
  const now = new Map(current.map((coin) => [statKey(coin.coin_type), coin]));
  const rows = shown.map((coin) => now.get(statKey(coin.coin_type)) ?? coin);
  const kept = new Set(shown.map((coin) => statKey(coin.coin_type)));
  return { rows, queued: current.filter((coin) => !kept.has(statKey(coin.coin_type))).length };
}

/** A live price line from market-cap frames (supply is fixed, so its shape is the price's): one point per `TRAIL_STEP_MS`. */
export type Trail = readonly (readonly [number, number])[];

/** The trail with this frame's point, or the same trail when its newest point is under a step old. */
export function extendTrail(trail: Trail | undefined, atMs: number, marketCapUsd: string | null): Trail | undefined {
  const value = marketCapUsd === null ? NaN : Number(marketCapUsd);
  if (!Number.isFinite(value) || value <= 0) return trail;
  const last = trail?.at(-1);
  if (last && atMs - last[0] < TRAIL_STEP_MS) return trail;
  return [...(trail ?? []), [atMs, value] as const].slice(-TRAIL_POINTS);
}

/** A real arrival: a coin entered a column (a new launch, a curve past 40 %, a migration). */
export type Arrival = Readonly<{ key: string; column: AppHomeColumn }>;

/**
 * The arrivals a reader can see: each coin must be in that column's rows as shown (after filters).
 * A coin a filter hides, or one that only moved rank, never glows.
 */
export function visibleArrivals(items: readonly Arrival[], lanes: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>): Readonly<{ rows: ReadonlySet<string>; lanes: ReadonlySet<AppHomeColumn> }> {
  const rows = new Set<string>();
  const shown = new Set<AppHomeColumn>();
  for (const item of items) {
    if (!lanes[item.column]?.some((coin) => statKey(coin.coin_type) === item.key)) continue;
    rows.add(item.key);
    shown.add(item.column);
  }
  return { rows, lanes: shown };
}

/**
 * The stream as the reader sees it, from each streamed pool's state. `down`: every pool is
 * reconnecting or refused, which only the socket does to all at once. `stale`: the relay is up but
 * its indexer has stopped, so the numbers are not moving. One pool the relay cannot serve is neither.
 */
export type StreamHealth = "live" | "stale" | "down";

const SOCKET_DOWN: ReadonlySet<MarketStreamState> = new Set(["reconnecting", "unavailable"]);

export function streamHealth(states: Iterable<MarketStreamState>): StreamHealth {
  let any = false;
  let down = true;
  let stale = false;
  for (const state of states) {
    any = true;
    if (!SOCKET_DOWN.has(state)) down = false;
    if (state === "stale") stale = true;
  }
  if (any && down) return "down";
  return stale ? "stale" : "live";
}
