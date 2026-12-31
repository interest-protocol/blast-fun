import { normalizeStructTag } from "@mysten/sui/utils";

import { APP_HOME_BONDING_MIN_BPS, APP_HOME_COLUMN_ROWS, APP_HOME_COLUMNS, appHomeLaneRows, appHomeNewRows, compareBondingProgress, compareNewProgress, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { appHomeFilterFacts, matchesAppHomeLaneFilter, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { HOME_NEW_SPAN_MS, HOME_TRENDING_WINDOWS, HOME_WINDOWS, type HomeTrendingWindow, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeRecentVolume } from "@blast/core/modules/social/contracts/home-schemas.ts";
import {
  HOME_ROLLING_WINDOWS, bpsOrNull, homeLaneBucketsOf, isCalendarMinute, homeLaneLaunchId, homeLaneRows, homeLaneStatOf, mergeHomeLaneStat, rolledHomeLaneTrades, withHomeLaneObservations,
  type HomeLaneBucket, type HomeLaneBuckets, type HomeLaneCoin, type HomeLaneStat, type HomeLaneView,
} from "@blast/core/modules/social/contracts/home-lanes.ts";
import { BALANCE_EVENT_SLOT } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { ActivityVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { coinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { frameDayChange, type CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { frameHolders, frameTradedSince } from "#web/components/launchpad/coin/frame-evidence.ts";
import type { MarketStreamState } from "#web/components/launchpad/market-stream-hub.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { hasSlur } from "@blast/core/modules/social/create/coin-text-policy.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, CREATE_TOKEN_DECIMALS, createQuoteOf } from "@blast/core/modules/social/contracts/create.ts";

/** A row's live price line gains a point at most this often: each redraw restyles the page. */
export const TRAIL_STEP_MS = 10_000;
const TRAIL_POINTS = 60;

/**
 * One transaction's trade, as this tab knows it: the identity its parts share, its trader once any part
 * of it names one, and whether it is the viewer's own (a receipt on this tab claimed it).
 */
export type HomeTradeGroup = Readonly<{ alias: string | null; firstFill: string | null; actor?: string; own?: true }>;

/** A whole-transaction hint can share a cue with the first fill. A residual has its own identity. */
export function reconcileHomeTrade(group: HomeTradeGroup | undefined, cursor: string, physical: boolean) {
  const [checkpoint, txSlot, eventSlot, part] = cursor.split(":");
  if (physical) {
    if (group?.firstFill) return { group, id: group.firstFill === cursor ? group.alias ?? cursor : cursor };
    const alias = group?.alias ?? null;
    return { group: { alias, firstFill: cursor }, id: alias ?? cursor };
  }
  if (eventSlot === BALANCE_EVENT_SLOT) {
    // The writer subtracts precise fills before classifying a residual (part one or later).
    if (part !== "0") return { group, id: cursor };
    if (group?.firstFill) return { group, id: group.alias ?? group.firstFill, actorOnly: true };
    return { group: group ?? { alias: cursor, firstFill: null }, id: cursor };
  }
  // An outside trade with a known event slot may share the cue for that same event.
  const event = `${checkpoint}:${txSlot}:${eventSlot}:0`;
  return { group, id: group?.firstFill === event ? group.alias ?? event : event };
}

export const MAX_RECENT_TRADES = 512;

/** Remembers `key`, dropping the oldest once the map holds more than the last 512 trades. */
export function rememberTrade<Value>(recent: Map<string, Value>, key: string, value: Value) {
  recent.set(key, value);
  if (recent.size <= MAX_RECENT_TRADES) return;
  const oldest = recent.keys().next().value;
  if (oldest !== undefined) recent.delete(oldest);
}

export type HomeTradeSeen = Map<string, Readonly<{ actor: string | null; venue?: ActivityVenue }>>;

/**
 * One trade hint or price-stream fill, recorded: its shared identity, its trader and venue as known so
 * far, and whether its row pops: once per list, even when only its trader is new to the shared record. `seen` is the list's own record;
 * `groups` is shared by every list, so a fill another list recorded still pops a row here.
 */
export function noteHomeTrade(
  { seen, groups }: Readonly<{ seen: HomeTradeSeen; groups: Map<string, HomeTradeGroup> }>,
  row: string,
  { cursor, side, quoteKey, venue, actor, physical, claimOwn }: Readonly<{
    cursor: string; side: string; quoteKey: string; venue?: ActivityVenue; actor?: string; physical: boolean;
    /** Whether a receipt on this tab says the viewer made this transaction (`checkpoint:slot`). */
    claimOwn?: (tx: string) => boolean;
  }>,
) {
  const [checkpoint, txSlot] = cursor.split(":", 2);
  const tx = `${row}:${side}:${checkpoint}:${txSlot}:${quoteKey}`;
  const transaction = groups.get(tx);
  // A record that only carries the trader or the claim has no fill identity to reconcile against.
  const prior = transaction && (transaction.alias !== null || transaction.firstFill !== null) ? transaction : undefined;
  const identity = reconcileHomeTrade(prior, cursor, physical);
  const trade = `${row}:${side}:${identity.id}`;
  const known = seen.get(trade);
  // The trader belongs to the whole transaction: a later fill or a residual of one buy is the same
  // trader's, and the tab's other lists (phone Posts keeps its own `seen`) know it as soon as one does.
  const trader = known?.actor ?? actor ?? transaction?.actor ?? null;
  // Asked for a trade new to this tab, by transaction rather than by this key, which also carries the
  // quote: a hint that names no quote coin is the same transaction as the fill that does. A report that
  // names its trader needs no receipt: the address already says whose it is.
  const own = transaction?.own === true || (known === undefined && trader === null && claimOwn?.(`${checkpoint}:${txSlot}`) === true);
  const tradeVenue = physical ? venue ?? known?.venue : known?.venue ?? venue;
  rememberTrade(seen, trade, { actor: trader, venue: tradeVenue });
  const group = identity.group ?? prior;
  if (group || trader || own) {
    rememberTrade(groups, tx, { alias: group?.alias ?? null, firstFill: group?.firstFill ?? null, ...(trader !== null && { actor: trader }), ...(own && { own: true }) });
  }
  return { id: identity.id, actorOnly: identity.actorOnly === true, trader, venue: tradeVenue, pop: known === undefined, own };
}

/** A coin's numbers from its newest `coin_stats` frame (and lifecycle frames), keyed by its normalized type. */
/**
 * One window's stream numbers. For a rolling window (`1m`, `5m`) the stream's buckets own: `untilMs`, the last ms
 * it holds a trade (past it the window traded nothing), and from a coin's own frames its `buckets`, so the tab
 * rolls the volume down with the clock as each one leaves. `rolled`: the volume is that exact roll, so a "0" is
 * no trade at all, not a sum still being priced.
 */
export type LiveWindow = Readonly<{
  volumeUsd: string | null; changeBps: number | null; atMs?: number; untilMs?: number; buckets?: readonly HomeLaneBucket[]; rolled?: true;
  /** Every trade in its buckets has a dollar price, says the server, so their sum is whole. */
  priced?: true;
  /** When a block with only the price change set `changeBps`; `atMs` stays the volume's time. */
  changeAtMs?: number;
  /** The server called the window's volume unknown at `atMs`, so no older one answers for it. */
  noTotal?: true;
  /** The stream had this window and said at `atMs` that it no longer knows it, so nothing older answers for it. */
  withdrawn?: true;
}>;
type LiveVolume = Readonly<{ usd: string | null; complete: boolean; checkpoint: number; atMs: number }>;
export type TapeTrades = Readonly<{ buys: number; sells: number; atMs: number }>;

export type LiveStat = Readonly<{
  checkpoint: number;
  /** The last market observation's time. Holder-only and volume-only frames cannot re-date it. */
  atMs: number;
  lifecycle: string | null;
  marketCapUsd: string | null;
  /** When the market cap was observed, once a later frame came without one; else `atMs`. */
  capAtMs?: number;
  /** The lane dates each figure (`HomeLaneStat.at`): one of the same moment as a read's stands. */
  dated?: true;
  /** A lane's market cap from a server that doesn't date it: it keeps the last one under a newer frame's time, so nobody knows how old it is. */
  capUndated?: true;
  /** The stream had a market cap and no longer knows it, so an older one does not stand in. */
  capGone?: true;
  /** The market cap's 24 h move, in basis points. */
  changeBps: number | null;
  /** When that move was observed, where it is not `atMs`. */
  changeAtMs?: number;
  holders: number | null;
  holdersAtMs: number | null;
  holdersCheckpoint?: number;
  holdersSinceCheckpoint?: number;
  holderBaseline5m?: NonNullable<AppHomeCoin["holder_baseline_5m"]>;
  progressBps: number | null;
  progressAtMs?: number;
  /** Per-window volume and change (blast-infra 1a); empty from an older relay. */
  windows: Readonly<Partial<Record<HomeTrendingWindow, LiveWindow>>>;
  tapeTrades?: Readonly<Partial<Record<HomeTrendingWindow, TapeTrades>>>;
  /** The current Dev wallet's share of supply (bps) and whether it sold any; null when unknown. */
  dev?: Readonly<{ bps: number | null; sold: boolean | null; boughtBps?: string; soldBps?: string }>;
  dayVolume?: LiveVolume;
  recentVolume?: LiveVolume;
  /** The coin's own frames prove a trade at or after this time (`frameTradedSince`). */
  tradedSinceMs?: number;
} & LiveTrader>;

/** A window's curve flow: [buyers, sellers, net buy USD as a signed cent string]; each null when unknown. */
export type LiveFlow = readonly [buyers: number | null, sellers: number | null, netUsd: string | null];

/**
 * The lane feed's trader stats (blast-fun#418), by name. Shares are basis points of supply, dollars
 * cent strings; null means the feed does not know, and an absent field was never sent. A newer
 * `flow` set replaces the whole set, and `flowAtMs` dates it.
 */
export type LiveTrader = Readonly<{
  top10Bps?: number | null;
  sniperBps?: number | null;
  insiderBps?: number | null;
  bundledBps?: number | null;
  liquidityUsd?: string | null;
  /** When `liquidityUsd` itself was read, never the time of a later update without it. */
  liquidityAtMs?: number;
  feesUsd?: string | null;
  flow?: Readonly<Partial<Record<HomeTrendingWindow, LiveFlow>>>;
  flowAtMs?: number;
}>;

/** The trader stats a lane stat carries, each only when its key is present. */
export function laneTrader(stat: Pick<HomeLaneStat, "t" | "t10" | "sn" | "ib" | "bb" | "lq" | "lqt" | "fe" | "fl" | "flt">): LiveTrader {
  return {
    ...(stat.t10 !== undefined && { top10Bps: stat.t10 }),
    ...(stat.sn !== undefined && { sniperBps: stat.sn }),
    ...(stat.ib !== undefined && { insiderBps: stat.ib }),
    ...(stat.bb !== undefined && { bundledBps: stat.bb }),
    ...(stat.lq !== undefined && { liquidityUsd: stat.lq, liquidityAtMs: stat.lqt ?? stat.t }),
    ...(stat.fe !== undefined && { feesUsd: stat.fe }),
    ...(stat.fl !== undefined && { flow: stat.fl, ...(stat.flt !== undefined && { flowAtMs: stat.flt }) }),
  };
}

const TRADER_FIELDS = ["top10Bps", "sniperBps", "insiderBps", "bundledBps", "liquidityUsd", "liquidityAtMs", "feesUsd", "flow", "flowAtMs"] as const;

/** The trader stats `stat` holds, to carry forward under a frame that lacks them. */
function heldTrader(stat: LiveTrader | undefined, frame: CoinStatsFrame): LiveTrader {
  if (!stat) return {};
  const held: LiveTrader = { ...stat, flow: withoutWithdrawn(stat.flow, frame) };
  return Object.fromEntries(TRADER_FIELDS.flatMap((field) => held[field] === undefined ? [] : [[field, held[field]]])) as LiveTrader;
}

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
const curveComplete = (lifecycle: string | null | undefined) => lifecycle === "migration_ready" || lifecycle === "migrated";

/** Each window's newer count of the two, by when it was counted. */
function newestTapeTrades(a: LiveStat["tapeTrades"], b: NonNullable<LiveStat["tapeTrades"]>): NonNullable<LiveStat["tapeTrades"]> {
  const out: Partial<Record<HomeTrendingWindow, TapeTrades>> = { ...a };
  for (const window of HOME_TRENDING_WINDOWS) {
    const next = b[window];
    if (next && next.atMs >= (out[window]?.atMs ?? 0)) out[window] = next;
  }
  return out;
}

const isRolling = (window: HomeTrendingWindow): window is (typeof HOME_ROLLING_WINDOWS)[number] => (HOME_ROLLING_WINDOWS as readonly string[]).includes(window);

function mergeTapeTrades(current: LiveStat["tapeTrades"], frame: CoinStatsFrame, buckets: HomeLaneBuckets): LiveStat["tapeTrades"] {
  let updated: Partial<Record<HomeTrendingWindow, TapeTrades>> | undefined;
  for (const window of HOME_TRENDING_WINDOWS) {
    if (isCalendarMinute(frame, window)) continue;
    const flow = frame.windows?.[window];
    // A rolling window counts the trades its volume sums: a `1m` total starts with the calendar minute, its slices 60 s back.
    const held = flow && isRolling(window) ? buckets.w[window] : undefined;
    const tally = (held && rolledHomeLaneTrades(held, frame.timestamp_ms))
      ?? ((flow?.buys == null || flow.sells == null) && window === "24h" ? frame.window_24h : flow);
    if (tally?.buys == null || tally.sells == null || frame.timestamp_ms < (current?.[window]?.atMs ?? 0)) continue;
    updated ??= { ...current };
    updated[window] = { buys: tally.buys, sells: tally.sells, atMs: frame.timestamp_ms };
  }
  return updated ?? current;
}

/**
 * Each window the frame carries. A rolling window takes the frame's buckets: its volume is their exact roll at the
 * frame's time, and the tab rolls it on (`windowFlow`). One whose trades the frame does not say keeps its total,
 * a block with only the price change keeps the volume it had, roll and all. A window the stream had and now sends as
 * null, alone or with all of them, is unknown now.
 */
function mergeLiveWindows(current: LiveStat["windows"] | undefined, frame: CoinStatsFrame, stat: HomeLaneStat, buckets: HomeLaneBuckets): LiveStat["windows"] {
  const windows: Partial<Record<HomeTrendingWindow, LiveWindow>> = { ...current };
  for (const window of HOME_TRENDING_WINDOWS) {
    const flow = frame.windows?.[window];
    if (windows[window] && isWithdrawn(frame, window)) windows[window] = { volumeUsd: null, changeBps: null, atMs: frame.timestamp_ms, withdrawn: true };
    if (flow) windows[window] = liveWindowOf(windows[window], window, flow, frame.timestamp_ms, stat, buckets);
  }
  return windows;
}

/** Whether the frame says it no longer knows a window. One that sends no windows at all says nothing. */
const isWithdrawn = (frame: CoinStatsFrame, window: HomeTrendingWindow) => frame.windows === null || frame.windows?.[window] === null;

/** What is left of a record by window once the frame's withdrawn ones are gone. */
function withoutWithdrawn<Each>(held: Readonly<Partial<Record<HomeTrendingWindow, Each>>> | undefined, frame: CoinStatsFrame) {
  if (!held || !HOME_TRENDING_WINDOWS.some((window) => held[window] && isWithdrawn(frame, window))) return held;
  return Object.fromEntries(Object.entries(held).filter(([window]) => !isWithdrawn(frame, window as HomeTrendingWindow))) as typeof held;
}

type FrameFlow = NonNullable<NonNullable<CoinStatsFrame["windows"]>[HomeTrendingWindow]>;

function liveWindowOf(before: LiveWindow | undefined, window: HomeTrendingWindow, flow: FrameFlow, atMs: number, stat: HomeLaneStat, buckets: HomeLaneBuckets): LiveWindow {
  const changeBps = bpsOrNull(flow.change_bps);
  // Only a frame that lists its buckets (or counts no trade) rolls by the clock; a bare total is a snapshot.
  const listed = window === "5m" ? flow.minutes : window === "1m" ? flow.slices : undefined;
  const held = isRolling(window) && (listed !== undefined || flow.trades === 0) ? buckets.w[window] : undefined;
  if (held) {
    const untilMs = isRolling(window) ? stat.wu?.[window] : undefined;
    const priced = (listed ?? []).every(({ trades, unpriced }) => trades === 0 || unpriced === 0);
    return { volumeUsd: stat.w[window]?.[0] ?? null, changeBps, atMs, buckets: held, rolled: true, ...(priced && { priced }), ...(untilMs !== undefined && { untilMs }) };
  }
  // A block with only the price change says nothing of trades: the volume, its time and its roll stand.
  // A calendar minute says it of other trades than the last 60 s.
  const calendar = window === "1m" && listed === undefined;
  const changeOnly = calendar || (flow.volume_usd == null && flow.trades == null && flow.buys == null && flow.sells == null);
  if (before && !before.withdrawn && changeOnly) return { ...before, changeBps, changeAtMs: atMs };
  return { volumeUsd: calendar ? null : flow.volume_usd ?? null, changeBps, atMs };
}

function newerRecentVolume(current: LiveStat["recentVolume"], frame: CoinStatsFrame): LiveStat["recentVolume"] {
  const recent = frame.volume_5m;
  return !recent || frame.timestamp_ms < (current?.atMs ?? 0)
    ? current
    : { usd: recent.usd, complete: recent.usd_complete, checkpoint: frame.checkpoint, atMs: frame.timestamp_ms };
}

function frameDev(frame: CoinStatsFrame): LiveStat["dev"] {
  const health = frame.health;
  if (!health || (health.dev_bps === undefined && health.dev_sold === undefined)) return;
  return {
    bps: health.dev_bps ?? null, sold: health.dev_sold ?? null,
    ...(health.dev_bought_bps != null && health.dev_sold_meme_bps != null &&
      { boughtBps: health.dev_bought_bps, soldBps: health.dev_sold_meme_bps }),
  };
}

function poolFrameProgress(current: LiveStat | undefined, frame: CoinStatsFrame): Pick<LiveStat, "progressBps" | "progressAtMs"> {
  if (frame.progress_bps != null) return { progressBps: frame.progress_bps, progressAtMs: frame.timestamp_ms };
  const progressAtMs = current?.progressAtMs ?? current?.atMs;
  return { progressBps: current?.progressBps ?? null, ...(progressAtMs === undefined ? {} : { progressAtMs }) };
}

const isPast = ({ checkpoint, atMs }: LiveStat, frame: CoinStatsFrame) => checkpoint > frame.checkpoint || (checkpoint === frame.checkpoint && atMs > frame.timestamp_ms);

/** The cap after a frame that sent `cap`: null once the stream had one takes it back, and no word keeps it, with its own time. */
function frameCap(current: LiveStat | undefined, cap: string | null | undefined): Pick<LiveStat, "marketCapUsd" | "capAtMs" | "capGone"> {
  const known = current?.marketCapUsd ?? null;
  if (cap == null && (current?.capGone || (cap === null && known !== null))) return { marketCapUsd: null, capGone: true };
  return cap == null && current && known !== null ? { marketCapUsd: known, capAtMs: current.capAtMs ?? current.atMs } : { marketCapUsd: cap ?? null };
}

/** The day's move after a frame that sent `change`: no word keeps the one known, with its own time. */
function frameMove(current: LiveStat | undefined, change: string | number | null | undefined): Pick<LiveStat, "changeBps" | "changeAtMs"> {
  if (change !== undefined || !current) return { changeBps: bpsOrNull(change) };
  return { changeBps: current.changeBps, changeAtMs: current.changeAtMs ?? current.atMs };
}

/**
 * The newer of what is known and a `coin_stats` frame (the pool fallback). The newest checkpoint wins; a frame
 * without holders keeps the last known count, and a lifecycle never goes back.
 */
export function mergeStat(current: LiveStat | undefined, frame: CoinStatsFrame): LiveStat {
  if (current && isPast(current, frame)) return current;
  const day = frame.volume_24h;
  const dayVolume = day?.usd === undefined ? current?.dayVolume : {
    usd: day.usd, complete: day.usd_complete ?? false, checkpoint: frame.checkpoint, atMs: frame.timestamp_ms,
  };
  const recentVolume = newerRecentVolume(current?.recentVolume, frame);
  const counted = frameHolders(frame);
  const holdersCheckpoint = counted ? frame.checkpoint : current?.holdersCheckpoint;
  const holdersSinceCheckpoint = counted ? frame.holders_since_checkpoint : current?.holdersSinceCheckpoint;
  const tradedSinceMs = Math.max(current?.tradedSinceMs ?? 0, frameTradedSince(frame));
  const cap = frame.market?.market_cap_usd;
  const change = frameDayChange(frame);
  const dev = frameDev(frame) ?? current?.dev;
  const buckets = homeLaneBucketsOf(frame);
  const tapeTrades = mergeTapeTrades(withoutWithdrawn(current?.tapeTrades, frame), frame, buckets);
  const stat = homeLaneStatOf(frame, buckets);
  return {
    checkpoint: frame.checkpoint,
    atMs: cap !== undefined || change !== undefined ? frame.timestamp_ms : current?.atMs ?? 0,
    lifecycle: later(current?.lifecycle ?? null, frame.lifecycle ?? null),
    ...frameCap(current, cap),
    ...frameMove(current, change),
    holders: (counted ?? current)?.holders ?? null,
    holdersAtMs: counted ? frame.timestamp_ms : current?.holdersAtMs ?? null,
    ...(holdersCheckpoint === undefined ? {} : { holdersCheckpoint }),
    ...(holdersSinceCheckpoint === undefined ? {} : { holdersSinceCheckpoint }),
    ...poolFrameProgress(current, frame),
    windows: mergeLiveWindows(current?.windows, frame, stat, buckets),
    ...(tapeTrades && { tapeTrades }),
    ...(dev && { dev }),
    ...(dayVolume === undefined ? {} : { dayVolume }),
    ...(recentVolume === undefined ? {} : { recentVolume }),
    ...(tradedSinceMs > 0 && { tradedSinceMs }),
    // A field the frame lacks keeps the last known; the frame's flow set replaces the held one whole.
    ...heldTrader(current, frame),
    ...laneTrader(stat),
  };
}

/**
 * A curve's `lifecycle` frame (the pool fallback): the curve moved to its next stage (live, ready to
 * migrate, migrated). The frame names no stage, so the next one after the last known is taken; `known` is the read's.
 */
export function advanceLifecycle(current: LiveStat | undefined, known: string | null, checkpoint: number, atMs: number): LiveStat {
  const from = later(known, current?.lifecycle ?? null);
  const next = LIFECYCLES[Math.min(stage(from) + 1, LIFECYCLES.length - 1)] ?? null;
  const base = current ?? { checkpoint, atMs, lifecycle: null, marketCapUsd: null, changeBps: null, holders: null, holdersAtMs: null, progressBps: null, windows: {} };
  return { ...base, lifecycle: next, ...(curveComplete(next) && { progressBps: 10_000, progressAtMs: atMs }) };
}

/**
 * The most pools the app Home streams when the relay serves no lanes (an older relay, or the lane
 * feed switched off): the rows in view. It equals `MARKET_STREAM_BUDGET.maxPoolsPerClient` (24), the hub's ceiling.
 */
export const APP_HOME_LIVE_POOLS = 24;

/** A pool-set change waits this long plus up to `POOL_SET_JITTER_MS`, so a launch does not make every tab send `set` at once. */
export const POOL_SET_DELAY_MS = 1_500;
export const POOL_SET_JITTER_MS = 1_000;

/** The pool whose stream carries a row's `coin_stats`: the read's, else its curve while it fills. */
export function rowPool(coin: AppHomeCoin): string | null {
  if (coin.pool_key) return coin.pool_key;
  return coin.launch_id && coin.curve && coin.curve.lifecycle !== "migrated" ? `blast_curve:${coin.launch_id}` : null;
}

/** Share the fallback budget across visible lanes. Reserve one slot for
 * incoming launches, then take a row from each lane in reading order. */
export function viewedPools(board: Board, inView: ReadonlySet<string>): readonly string[] {
  const pools = new Set<string>();
  const visible = APP_HOME_COLUMNS.map((lane) => board[lane].flatMap((coin) => {
    const pool = inView.has(statKey(coin.coin_type)) && rowPool(coin);
    return pool ? [pool] : [];
  }));
  const first = visible[0]?.shift();
  if (first) pools.add(first);
  const rows = Math.max(...visible.map((lane) => lane.length));
  for (let i = 0; i < rows && pools.size < APP_HOME_LIVE_POOLS; i++) {
    for (const lane of visible) {
      const pool = lane[i];
      if (pool && pools.size < APP_HOME_LIVE_POOLS) pools.add(pool);
    }
  }
  return [...pools].toSorted();
}

type Stage = Readonly<{ lifecycle: string | null; progressBps: number | null }>;

/** A lifecycle update can announce a migration. Rank changes are silent. */
export function statArrival(before: Stage, after: Stage): "graduated" | null {
  return after.lifecycle === "migrated" && before.lifecycle !== "migrated" ? "graduated" : null;
}

const NO_ACTIVITY = { participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null, preview: [] };

/** What the read says about a row's curve, before any live frame. */
export function readStage(coin: AppHomeCoin): Stage {
  return { lifecycle: coin.curve?.lifecycle ?? (coin.lifecycle === "migrated" ? "migrated" : null), progressBps: coin.progress_bps };
}

/**
 * A launch from the stream's New page as a Home row (the pool fallback), or null when New would not
 * list it (Home's read rules: a live curve with known progress, a quote Create raises other than test SUI, a
 * ticker, no slur). Its numbers come from `coin_stats` once the curve streams; until then it shows its progress and age.
 */
export function launchRowOf(row: DiscoveryRow, window: HomeWindow, nowMs: number): AppHomeCoin | null {
  const quote = createQuoteOf(row.quoteType);
  if (row.lifecycle !== "live" || !row.symbol || !quote || quote.quote_type === CREATE_TEST_SUI_QUOTE_TYPE || hasSlur(row)) return null;
  if (row.progressBps === null || row.createdAtMs <= nowMs - HOME_NEW_SPAN_MS) return null;
  return {
    presale_id: null, coin_type: row.coinType, symbol: row.symbol, name: row.name ?? row.symbol, icon_url: row.iconUrl,
    ...(row.verifiedTeam ? { verified_team: true } : {}),
    ...(row.postQuantum ? { post_quantum: row.postQuantum } : {}),
    // The stream's row has no coin decimals; nothing on Home reads them for a curve (the curve sheet reads its launch).
    decimals: CREATE_TOKEN_DECIMALS,
    lifecycle: "live", venue: "blast_curve", tradable: true, opened_ms: row.createdAtMs, launched_ms: row.createdAtMs, launch_id: row.launchId,
    curve: { lifecycle: "live", progress_bps: row.progressBps, quote_remaining: row.quoteRemaining },
    graduated_ms: null,
    quote: { type: quote.quote_type, symbol: quote.symbol, decimals: quote.decimals },
    price_usd: null, price_as_of_ms: null, change_24h_bps: null, spark: [], holders: null, holders_as_of_ms: null, fdv_usd: null,
    activity: { scope: "pool", window, from_ms: nowMs, to_ms: nowMs, ...NO_ACTIVITY },
    discussion: { posts: 0 }, rank: { score: 0, why: "new" }, sale: null, top_holders: { holders: [], share_bps: null },
    market_cap_usd: null, volume_usd: "0.00", last_trade_ms: null, progress_bps: row.progressBps, known_deployer: false,
    links: { x: null, telegram: null, website: null }, pool_key: `blast_curve:${row.launchId}`,
  };
}

/**
 * A lifecycle frame can close the curve, but it does not identify a swap pool.
 * Only the subsequent indexed DEX row can enable Swap and subscribe to that pool.
 */
function closedCurve(coin: AppHomeCoin, stage: "migration_ready" | "migrated"): AppHomeCoin {
  return {
    ...coin,
    ...(stage === "migrated" && { lifecycle: stage, pool_key: null }),
    tradable: false,
    curve: coin.curve ? { ...coin.curve, lifecycle: stage, progress_bps: 10_000 } : null,
    progress_bps: 10_000,
  };
}

export type Board = Readonly<Record<AppHomeColumn, readonly AppHomeCoin[]>>;
export type LaneViews = Readonly<Partial<Record<AppHomeColumn, HomeLaneView>>>;

const hasDatedCounts = (stat: HomeLaneStat) => stat.nt !== undefined && HOME_WINDOWS.some((window) => stat.n?.[window] !== undefined);
const hasLaneObservations = (stat: HomeLaneStat) => stat.ht !== undefined || stat.dv !== undefined || stat.rv !== undefined || hasDatedCounts(stat);

// A later market-only frame must not advance retained volume. A lane can
// also carry a dated daily total from before its most recent price.
function laneWindowTimes(stat: HomeLaneStat, window: HomeTrendingWindow) {
  if (stat.at && window !== "1m") {
    const atMs = stat.at[window] ?? stat.t;
    return { atMs, ...(window === "24h" && { changeAtMs: stat.at.c ?? stat.t }), ...(atMs > 0 && stat.w[window]?.[0] === null && { noTotal: true as const }) };
  }
  if (window === "24h" && stat.dv && stat.dv[3] < stat.t) return { atMs: stat.dv[3], changeAtMs: stat.t };
  return { atMs: stat.t };
}

/**
 * A lane stat's windows. A rolling window hints rolls (`wu` set, or a "0" its buckets emptied) is exact; one a read
 * took (`wu` 0) is as the read gave it, with no deadline.
 */
function laneWindows(stat: HomeLaneStat): Partial<Record<HomeTrendingWindow, LiveWindow>> {
  const windows: Partial<Record<HomeTrendingWindow, LiveWindow>> = {};
  for (const window of HOME_TRENDING_WINDOWS) {
    const flow = stat.w[window];
    if (!flow) continue;
    const until = isRolling(window) ? stat.wu?.[window] : undefined;
    const rolled = isRolling(window) && (until === undefined ? flow[0] === "0" : until > 0);
    // The server sends the day window's own move as both. Older hints can carry the
    // previous window move alongside a newer price and its daily comparison.
    const changeBps = window === "24h" ? stat.c ?? flow[1] : flow[1];
    windows[window] = { volumeUsd: flow[0], changeBps, ...laneWindowTimes(stat, window), ...(until && { untilMs: until }), ...(rolled && { rolled: true as const }) };
  }
  return windows;
}

/** Each window's counts, dated when they were counted. */
function laneTapeTrades(stat: HomeLaneStat): Partial<Record<HomeTrendingWindow, TapeTrades>> | undefined {
  if (!stat.n || stat.nt === undefined) return undefined;
  let tapeTrades: Partial<Record<HomeTrendingWindow, TapeTrades>> | undefined;
  // A lane counts the app Home's windows only: a `1m` tally comes from the coin's own frames.
  for (const window of HOME_WINDOWS) {
    const counted = stat.n[window];
    if (counted) (tapeTrades ??= {})[window] = { buys: counted[0], sells: counted[1], atMs: stat.nt };
  }
  return tapeTrades;
}

/** A lane's market cap and day's move, with their times where the server says them. */
function laneMarket({ at, c, gone, m, t }: HomeLaneStat): Pick<LiveStat, "marketCapUsd" | "capAtMs" | "capGone" | "capUndated" | "changeBps" | "changeAtMs" | "dated"> {
  if (at) {
    const capAtMs = at.m ?? t;
    return { marketCapUsd: m, capAtMs, ...(m === null && capAtMs > 0 && { capGone: true }), changeBps: c, changeAtMs: at.c ?? t, dated: true };
  }
  return gone ? { marketCapUsd: null, capGone: true, changeBps: c } : { marketCapUsd: m, ...(m !== null && { capUndated: true }), changeBps: c };
}

/** An indexed lane snapshot can carry dated observations even before the first live price. */
export function laneStat(stat: HomeLaneStat): LiveStat | null {
  const marketLive = stat.k !== 0;
  if (!marketLive && !hasLaneObservations(stat)) return null;
  const windows = marketLive ? laneWindows(stat) : {};
  const holderBaseline5m = stat.hb && {
    holders: stat.hb[0], holders_at_start: stat.hb[1], market_checkpoint: stat.hb[2],
    as_of_ms: stat.hb[3], valid_until_ms: stat.hb[4],
  };
  const dayVolume = stat.dv && { usd: stat.dv[0], complete: stat.dv[1], checkpoint: stat.dv[2], atMs: stat.dv[3] };
  const recentVolume = stat.rv && { usd: stat.rv[0], complete: stat.rv[1], checkpoint: stat.rv[2], atMs: stat.rv[3] };
  const tapeTrades = laneTapeTrades(stat);
  const market = marketLive
    ? { atMs: stat.t, lifecycle: stat.l, ...laneMarket(stat), progressBps: stat.p }
    : { atMs: 0, lifecycle: null, marketCapUsd: null, changeBps: null, progressBps: null };
  return {
    checkpoint: stat.k, ...market, holders: marketLive || stat.ht !== undefined ? stat.h : null, holdersAtMs: stat.ht ?? null, windows,
    ...(stat.hk === undefined ? {} : { holdersCheckpoint: stat.hk }),
    ...(stat.hs === undefined ? {} : { holdersSinceCheckpoint: stat.hs }),
    ...(holderBaseline5m === undefined ? {} : { holderBaseline5m }),
    ...(dayVolume === undefined ? {} : { dayVolume }),
    ...(recentVolume === undefined ? {} : { recentVolume }),
    ...(tapeTrades && { tapeTrades }),
    ...(stat.dw && { dev: { bps: stat.dw[0], sold: stat.dw[1] } }),
    ...laneTrader(stat),
  };
}

function mergeLaneCoinStats(previous: HomeLaneStat | undefined, next: HomeLaneStat): HomeLaneStat {
  if (!previous) return mergeHomeLaneStat(undefined, next);
  if ((next.k === 0) !== (previous.k === 0)) {
    // The opening snapshot dates the tally alone. Keep the streamed price and its own time.
    const market = next.k === 0 ? previous : next;
    const opening = next.k === 0 ? next : previous;
    const stat = withHomeLaneObservations(market, opening.ht === undefined ? { ...opening, h: null } : opening);
    return market.l === "live" && opening.l === "live" && hasDatedCounts(opening) && (opening.nt ?? -1) > (market.nt ?? -1)
      ? { ...stat, n: opening.n, nt: opening.nt } : stat;
  }
  const older = next.k < previous.k || (next.k === previous.k && next.t < previous.t);
  return older ? mergeHomeLaneStat(next, previous) : mergeHomeLaneStat(previous, next);
}

type RetainedMarket = { pool: string | null; closed: boolean };

function mergeLaneView(merged: Map<string, HomeLaneStat>, view: HomeLaneView, markets?: ReadonlyMap<string, RetainedMarket>) {
  for (const coin of view.coins.values()) {
    const stat = coin.s;
    const key = statKey(coin.coin);
    if (markets) {
      const market = markets.get(key);
      if (!market || !coin.pool || market.pool !== coin.pool) continue;
      // The indexed stage can close a curve even before it streams a price.
      if (coin.pool.startsWith("blast_curve:") && (curveComplete(coin.cl) || curveComplete(stat.l))) market.closed = true;
    }
    if (stat.k === 0 && !hasLaneObservations(stat)) continue;
    merged.set(key, mergeLaneCoinStats(merged.get(key), stat));
  }
}

const EMPTY_STAT: LiveStat = {
  checkpoint: 0, atMs: 0, lifecycle: null, marketCapUsd: null, changeBps: null,
  holders: null, holdersAtMs: null, progressBps: null, windows: {},
};

/** Merge observations for coins that appear in more than one lane. */
export function laneStats(views: LaneViews, retainedFor?: Board): LiveStats {
  // While HTTP owns the rows, keep observations only for the same market.
  // A stale lane cannot move a curve to Graduated without a matching DEX row.
  const markets = retainedFor && new Map<string, RetainedMarket>(APP_HOME_COLUMNS.flatMap((column) =>
    retainedFor[column].map((row) => [statKey(row.coin_type), { pool: rowPool(row), closed: false }] as const)));
  const merged = new Map<string, HomeLaneStat>();
  for (const lane of APP_HOME_COLUMNS) {
    const view = views[lane];
    if (view) mergeLaneView(merged, view, markets);
  }
  const stats = new Map<string, LiveStat>();
  for (const [key, stat] of merged) {
    const live = laneStat(stat);
    if (live) stats.set(key, retainedFor ? { ...live, lifecycle: null } : live);
  }
  // Closure is irreversible for this pool. A retained frame cannot name its
  // replacement, so wait in Bonding for the authoritative DEX row.
  if (!markets) return stats;
  for (const [key, market] of markets) {
    if (market.closed) stats.set(key, { ...(stats.get(key) ?? EMPTY_STAT), lifecycle: "migration_ready" });
  }
  return stats;
}

function newerPoolProgress(lane: LiveStat, pool: LiveStat): Pick<LiveStat, "progressBps" | "progressAtMs"> | null {
  if (pool.progressBps === null) return null;
  const progressAtMs = pool.progressAtMs ?? pool.atMs;
  const laneProgressAtMs = lane.progressAtMs ?? lane.atMs;
  if (lane.progressBps !== null && (progressAtMs < laneProgressAtMs
    || (progressAtMs === laneProgressAtMs && pool.checkpoint <= lane.checkpoint))) return null;
  return { progressBps: pool.progressBps, progressAtMs };
}

function newerPoolMarket(lane: LiveStat, pool: LiveStat): Partial<LiveStat> | null {
  const progress = newerPoolProgress(lane, pool);
  const [laneCapAt, laneMoveAt] = [lane.capAtMs ?? lane.atMs, lane.changeAtMs ?? lane.atMs];
  // Each figure by its own time: a newer pool frame can still hold a cap or a move from before the lane's.
  const caps = (pool.capGone === true || pool.marketCapUsd !== null) && (pool.capAtMs ?? pool.atMs) >= laneCapAt;
  const moves = (pool.windows["24h"] !== undefined || pool.changeBps !== null) && (pool.changeAtMs ?? pool.atMs) >= laneMoveAt;
  const lifecycle = later(lane.lifecycle, pool.lifecycle);
  const newer = pool.checkpoint >= lane.checkpoint && pool.atMs >= lane.atMs
    && (pool.checkpoint > lane.checkpoint || pool.atMs > lane.atMs);
  if (!newer && !progress && lifecycle === lane.lifecycle) return null;
  return {
    ...(newer && {
      checkpoint: pool.checkpoint, atMs: pool.atMs,
      progressAtMs: lane.progressAtMs ?? lane.atMs,
      marketCapUsd: (caps ? pool : lane).marketCapUsd,
      capAtMs: caps ? pool.capAtMs : laneCapAt,
      capUndated: caps ? undefined : lane.capUndated,
      capGone: (caps ? pool : lane).capGone,
      changeBps: moves ? pool.changeBps : lane.changeBps,
      changeAtMs: moves ? pool.changeAtMs : laneMoveAt,
      windows: pool.windows,
    }),
    ...progress,
    lifecycle,
  };
}

/** Keep newer pool observations across a lane outage. Fresh basic lanes keep ownership of market fields. */
export function withLegacyPoolMetrics(lanes: LiveStats, pools: LiveStats, poolOwnsMarket = false): LiveStats {
  const stats = new Map(lanes);
  for (const [key, pool] of pools) {
    const lane = lanes.get(key) ?? EMPTY_STAT;
    const observedPoolHolders = pool.holdersAtMs !== null && (lane.holdersAtMs === null ||
      (pool.holdersAtMs >= lane.holdersAtMs && (pool.holdersCheckpoint ?? 0) >= (lane.holdersCheckpoint ?? 0)));
    const day = newerVolume(lane.dayVolume, pool.dayVolume);
    const recent = newerVolume(lane.recentVolume, pool.recentVolume);
    const market = poolOwnsMarket ? newerPoolMarket(lane, pool) : null;
    // Trader stats the lanes have not sent come from the pool, field by field.
    const poolTrader = Object.fromEntries(TRADER_FIELDS.flatMap((field) => lane[field] === undefined && pool[field] !== undefined ? [[field, pool[field]]] : [])) as LiveTrader;
    const traderOnly = Object.keys(poolTrader).length > 0;
    if (!observedPoolHolders && day === lane.dayVolume && recent === lane.recentVolume && !market && !pool.tapeTrades && !pool.tradedSinceMs && !traderOnly) continue;
    stats.set(key, {
      ...lane,
      ...market,
      ...(observedPoolHolders && {
        holders: pool.holders, holdersAtMs: pool.holdersAtMs,
        holdersCheckpoint: pool.holdersCheckpoint, holdersSinceCheckpoint: pool.holdersSinceCheckpoint,
      }),
      ...(day && { dayVolume: day }),
      ...(recent && { recentVolume: recent }),
      ...(pool.tapeTrades && { tapeTrades: newestTapeTrades(lane.tapeTrades, pool.tapeTrades) }),
      ...(pool.tradedSinceMs && { tradedSinceMs: pool.tradedSinceMs }),
      ...((observedPoolHolders || lane.dev === undefined) && pool.dev !== undefined && { dev: pool.dev }),
      ...poolTrader,
    });
  }
  return stats;
}

export function newerVolume(current: LiveVolume | undefined, incoming: LiveVolume | undefined): LiveVolume | undefined {
  if (!incoming || (current && (incoming.checkpoint < current.checkpoint || incoming.atMs < current.atMs))) return current;
  return incoming;
}

export function recentVolumeOf(observation: HomeRecentVolume | undefined): LiveVolume | undefined {
  return observation && {
    usd: observation.usd, complete: observation.usd_complete, checkpoint: observation.market_checkpoint, atMs: observation.as_of_ms,
  };
}

/** The raise a lane coin carries while its presale is raising. */
function laneSale({ r }: HomeLaneCoin): AppHomeCoin["sale"] {
  return r ? { raised: r[0], raise_target: r[1], participants: r[2], start_ms: r[3], end_ms: r[4] } : null;
}

/** A presale that has not opened its pool: its place on the lanes is its fill, as a curve's is its bonding. */
const isRaising = (coin: Pick<AppHomeCoin, "presale_id" | "lifecycle">) => coin.presale_id !== null && coin.lifecycle !== "migrated";

/** An open presale past its end under its target: refunds only, so it leaves the lanes on the tab's own clock. */
function missedTarget({ lifecycle, sale }: AppHomeCoin, nowMs: number): boolean {
  return lifecycle === "open" && sale !== null && sale.end_ms <= nowMs && BigInt(sale.raised) < BigInt(sale.raise_target);
}

/**
 * A lane row's dollars in the window. A stat from the lanes' own read (`k` 0) never streams its window, so the row carries
 * them: null when that read can't sum them, or when a stream that dates its figures can't.
 */
function laneVolume({ at, k, w }: HomeLaneStat, window: HomeWindow): Readonly<{ volume_usd: string; dex_volume?: Omit<NonNullable<AppHomeCoin["dex_volume"]>, "venues"> }> {
  const volume = w[window]?.[0];
  if (volume === null && (k === 0 || at !== undefined)) return { volume_usd: "0.00", dex_volume: { usd: null, usd_complete: false } };
  return { volume_usd: volume ?? "0.00", ...(k === 0 && Number(volume) > 0 && { dex_volume: { usd: volume!, usd_complete: true } }) };
}

/**
 * A lane coin the read does not hold (a launch, or a coin the lanes' fresher read added) as a Home
 * row: the fields a row and a card show, with the lane's numbers. A streamed stat is newer than the row.
 * The lane carries the read's `hot` as `f`; a coin without it wears no flame until the next board read decides.
 * Null for a coin Home does not list (`hasSlur`), as the read leaves it out.
 */
export function laneRowOf(coin: HomeLaneCoin, window: HomeWindow): AppHomeCoin | null {
  const known = typeof coin.q === "number" ? coinCatalog().raise.find((listed) => listed.raiseOrder === coin.q) : null;
  const quote = typeof coin.q !== "number" ? { type: coin.q.t, symbol: coin.q.s, decimals: coin.q.d }
    : known ? { type: known.coinType, symbol: known.symbol, decimals: known.decimals } : null;
  // A raise coin this page's list does not have yet: the row would name no quote, so it waits for the read.
  if (!quote || hasSlur({ name: coin.name, symbol: coin.sym })) return null;
  const s = coin.s;
  const at = s.k ? null : s.t;
  const sale = laneSale(coin);
  // A raising presale without its raise (a relay older than `r` sent it) waits for the read too.
  if (coin.sale && coin.x !== "migrated" && !sale) return null;
  return {
    presale_id: coin.sale ?? null, coin_type: coin.coin, symbol: coin.sym, name: coin.name, icon_url: coin.icon ?? null,
    ...(coin.v ? { verified_team: true } : {}),
    ...(coin.f === undefined ? {} : { hot: coin.f === 1 }),
    ...(coin.al === undefined ? {} : { allowlisted: coin.al === 1 }),
    decimals: coin.dec, lifecycle: coin.x, venue: coin.venue, tradable: coin.tr, opened_ms: coin.born, launched_ms: sale ? null : coin.born, launch_id: homeLaneLaunchId(coin),
    curve: coin.cl ? { lifecycle: coin.cl, progress_bps: s.p, quote_remaining: null } : null,
    graduated_ms: coin.g ?? null, quote,
    price_usd: null, price_as_of_ms: at, change_24h_bps: s.c, spark: [], holders: s.h, holders_as_of_ms: s.ht ?? null, fdv_usd: null,
    activity: { scope: "pool", window, from_ms: 0, to_ms: 0, ...NO_ACTIVITY },
    discussion: { posts: 0 }, rank: { score: 0, why: "new" }, sale, top_holders: { holders: [], share_bps: null },
    market_cap_usd: s.m, ...laneVolume(s, window), last_trade_ms: s.a ?? null, progress_bps: s.p, known_deployer: coin.kd === 1,
    links: { x: null, telegram: null, website: null }, pool_key: coin.pool,
  } as AppHomeCoin;
}

// A lane can update progress without supplying a new price. Keep that time local to the board.
type BoardRow = AppHomeCoin & { readonly progressAtMs?: number };
const progressTime = (row: BoardRow) => row.progressAtMs ?? row.price_as_of_ms ?? 0;

/** Whether `row` is at least as fresh a reading of its coin as `other`. Commits only ever add to a raise, so a presale's larger one is newer, whatever its time. */
function isAsFresh(row: BoardRow, other: BoardRow): boolean {
  if (row.sale && other.sale && isRaising(row) && isRaising(other)) return BigInt(row.sale.raised) >= BigInt(other.sale.raised);
  return progressTime(row) >= progressTime(other);
}

/** A raising presale takes another reading's raise unless its own is further along: commits only ever add to it, and funded is final. */
function furtherRaise(read: BoardRow, next: Pick<BoardRow, "lifecycle" | "sale" | "progress_bps" | "progressAtMs">): BoardRow {
  if (!next.sale || !read.sale || BigInt(next.sale.raised) < BigInt(read.sale.raised)) return read;
  return {
    ...read, lifecycle: read.lifecycle === "funded" ? read.lifecycle : next.lifecycle, sale: { ...read.sale, ...next.sale },
    progress_bps: next.progress_bps ?? read.progress_bps, ...(next.progressAtMs !== undefined && { progressAtMs: next.progressAtMs }),
  };
}

const laneRaise = (coin: HomeLaneCoin) => ({ lifecycle: coin.x, sale: laneSale(coin), progress_bps: coin.s.p, progressAtMs: coin.s.t });

/**
 * A read row with the lane's numbers when the lane's are newer but not streamed (`k` 0: the lanes'
 * own read, about 10 s fresh), so a row without a held pool still moves.
 */
function fresherRow(read: AppHomeCoin, coin: HomeLaneCoin, window: HomeWindow): BoardRow {
  if (isRaising(read)) return furtherRaise(read, laneRaise(coin));
  const s = coin.s;
  // The lane's newest trade counts whatever its numbers' age: streamed stats name no trade time.
  const ready = coin.cl === "migration_ready" && read.curve?.lifecycle === "live"
    ? { ...read, lifecycle: coin.x, curve: { ...read.curve, lifecycle: coin.cl, progress_bps: 10_000 }, progress_bps: 10_000 }
    : read;
  const traded = s.a !== undefined && s.a > (ready.last_trade_ms ?? -1) ? { ...ready, last_trade_ms: s.a } : ready;
  // A lane can carry a count over from a previous frame. Its price time cannot date that count.
  const counted = s.k === 0 && traded.holders === null && !traded.holder_observation && s.h !== null ? { ...traded, holders: s.h } : traded;
  // The lanes' flame comes from a newer read than the tab's (it is the publisher's, every pass).
  const row = coin.f === undefined ? counted : { ...counted, hot: coin.f === 1 };
  if (s.k !== 0 || s.t <= (row.price_as_of_ms ?? 0)) return row;
  return {
    ...row, market_cap_usd: s.m ?? row.market_cap_usd, change_24h_bps: s.c ?? row.change_24h_bps, progress_bps: curveComplete(row.curve?.lifecycle) ? 10_000 : s.p ?? row.progress_bps,
    ...(s.p != null && { progressAtMs: s.t }),
    // The lane carries no price: `price_usd` and its time stay the read's.
    volume_usd: s.w[window]?.[0] ?? row.volume_usd,
  };
}

/**
 * The columns from the lanes the tab follows, in the window's order: each coin as the read has it
 * when it does (its full row, with the lane's newer numbers), else from the lane. A lane the tab does
 * not follow keeps the read's column.
 */
export function laneBoard(read: Board, views: LaneViews, window: HomeWindow): Board {
  const migrated = new Map(read.graduated.map((coin) => [statKey(coin.coin_type), coin]));
  const rows = new Map<string, AppHomeCoin>();
  for (const column of APP_HOME_COLUMNS) for (const coin of read[column]) rows.set(statKey(coin.coin_type), coin);
  const ready = new Map([...read.new, ...read.graduating].filter((coin) => readStage(coin).lifecycle === "migration_ready")
    .map((coin) => [statKey(coin.coin_type), coin]));
  const staleCurves = new Set<string>();
  const lane = (column: AppHomeColumn) => {
    const view = views[column];
    if (!view) return read[column];
    const ownRows = new Map(read[column].map((coin) => [statKey(coin.coin_type), coin]));
    return homeLaneRows(view, window).flatMap((coin) => {
      const key = statKey(coin.coin);
      if (column !== "graduated" && migrated.has(key)) {
        staleCurves.add(key);
        return [];
      }
      const indexedReady = ready.get(key);
      if (indexedReady && column === "new") return [];
      if (indexedReady && column === "graduating" && coin.cl !== "migration_ready") return [indexedReady];
      // A newer Graduated snapshot supplies the DEX identity when HTTP only knows its old curve.
      const row = ownRows.get(key) ?? (column === "graduated" ? undefined : rows.get(key));
      const shown = row && row.pool_key === coin.pool
        ? fresherRow(row, coin, window) : laneRowOf(coin, window);
      return shown ? [shown] : [];
    });
  };
  const fresh = lane("new");
  const bonding = lane("graduating");
  const graduated = lane("graduated");
  const published = new Set(graduated.map((coin) => statKey(coin.coin_type)));
  // A stale curve membership confirms that the lane frame has yet to see this HTTP migration.
  const missing = [...staleCurves].filter((key) => !published.has(key)).map((key) => migrated.get(key)!);
  return { new: fresh, graduating: bonding, graduated: [...missing, ...graduated] };
}

/** Select the same progress for ranking and display when a stat outlives its subscribed pool. */
export function currentProgress(row: AppHomeCoin, stat: LiveStat | undefined, indexed = row.progress_bps): number | null {
  if (row.curve && (curveComplete(row.curve.lifecycle) || curveComplete(stat?.lifecycle))) return 10_000;
  if (!stat || (indexed !== null && (stat.progressAtMs ?? stat.atMs) < progressTime(row))) return indexed;
  return stat.progressBps ?? indexed;
}

const boardKey = (coin: AppHomeCoin) => statKey(coin.coin_type);

/** Collapse stale copies before ranking. A confirmed migration wins even if its price is older. */
function boardMembership(read: Board, launches: readonly AppHomeCoin[], nowMs: number) {
  const graduated = new Map(read.graduated.map((coin) => [boardKey(coin), coin]));
  const movedIn = new Map<string, AppHomeCoin>();
  const ready = new Set<string>();
  const curves = new Map<string, AppHomeCoin>();
  // Only transient launch hints expire. Indexed New rows can be any age.
  for (const coin of launches) {
    if ((coin.launched_ms ?? coin.opened_ms ?? nowMs) > nowMs - HOME_NEW_SPAN_MS) curves.set(boardKey(coin), coin);
  }
  for (const coin of [...read.new, ...read.graduating]) {
    const key = boardKey(coin);
    if (graduated.has(key)) continue;
    const previous = curves.get(key);
    if (!previous || isAsFresh(coin, previous)) curves.set(key, coin);
    const lifecycle = readStage(coin).lifecycle;
    if (lifecycle === "migration_ready") ready.add(key);
    if (lifecycle === "migrated") movedIn.set(key, closedCurve(coin, "migrated"));
  }
  return { graduated, movedIn, ready, curves };
}

function curvePosition(coin: AppHomeCoin, stat: LiveStat | undefined, ready: boolean) {
  const closing = ready || stat?.lifecycle === "migration_ready";
  const progressBps = closing ? 10_000 : currentProgress(coin, stat);
  if (progressBps === null || (!closing && !isRaising(coin) && readStage(coin).lifecycle !== "live")) return null;
  const column: AppHomeColumn = progressBps < APP_HOME_BONDING_MIN_BPS ? "new" : "graduating";
  return { closing, progressBps, column };
}

/** Where one coin read on its own belongs right now, by the board's rules and its newest progress; null when no lane lists it. */
export function livePosition(coin: AppHomeCoin, stat: LiveStat | undefined, nowMs: number): Readonly<{ column: AppHomeColumn; coin: AppHomeCoin; progressBps: number }> | null {
  const { lifecycle } = readStage(coin);
  if (lifecycle === "migrated") return { column: "graduated", coin, progressBps: 10_000 };
  if (stat?.lifecycle === "migrated") return { column: "graduated", coin: closedCurve(coin, "migrated"), progressBps: 10_000 };
  const position = missedTarget(coin, nowMs) ? null : curvePosition(coin, stat, lifecycle === "migration_ready");
  if (!position) return null;
  const { column, progressBps, closing } = position;
  return { column, coin: closing ? closedCurve(coin, "migration_ready") : coin, progressBps };
}

/**
 * Resolve each type once across HTTP, independently refreshed lanes and discovery. `filters` names the lanes the
 * read already filtered: a row its own progress moves into one must match that lane's filter too.
 */
export function liveBoard(read: Board, launches: readonly AppHomeCoin[], stats: LiveStats, nowMs: number,
  filters: AppHomeFilters = {}): Board {
  const { graduated, movedIn, ready, curves } = boardMembership(read, launches, nowMs);
  const accepts = (column: AppHomeColumn, key: string, coin: AppHomeCoin, progressBps: number) => !filters[column]
    || read[column].some((row) => boardKey(row) === key)
    || matchesAppHomeLaneFilter(filters[column], { ...appHomeFilterFacts(coin), progressBps }, nowMs);
  const fresh = [];
  const bonding = [];
  for (const [key, coin] of curves) {
    if (graduated.has(key) || movedIn.has(key) || missedTarget(coin, nowMs)) continue;
    const stat = stats.get(key);
    if (stat?.lifecycle === "migrated") {
      movedIn.set(key, closedCurve(coin, "migrated"));
      continue;
    }
    const position = curvePosition(coin, stat, ready.has(key));
    if (!position) continue;
    const { column, progressBps, closing } = position;
    if (!accepts(column, key, coin, progressBps)) continue;
    if (column === "new") fresh.push({ coin, coinType: coin.coin_type, progressBps, launchedMs: coin.launched_ms ?? coin.sale?.start_ms ?? coin.opened_ms ?? null });
    else bonding.push({ coin: closing ? closedCurve(coin, "migration_ready") : coin, coinType: coin.coin_type, progressBps });
  }
  return {
    new: appHomeNewRows(fresh.sort(compareNewProgress), ({ coin }) => isRaising(coin), ({ coin, launchedMs }) => coin.sale ? null : launchedMs).map(({ coin }) => coin),
    graduating: appHomeLaneRows(bonding.sort(compareBondingProgress), ({ coin }) => isRaising(coin)).map(({ coin }) => coin),
    graduated: [...movedIn.values(), ...graduated.values()].slice(0, APP_HOME_COLUMN_ROWS),
  };
}

/**
 * A filtered answer whose presales take the live board's raise where that is further along, so an older raise is not
 * read as a missed target. One that trades on the live board by now leaves New and Bonding.
 */
export function withLiveRaises(read: Board, live: Board | null): Board {
  if (!live) return read;
  const current = new Map([...live.new, ...live.graduating, ...live.graduated].filter((row) => row.presale_id !== null).map((row) => [row.presale_id, row]));
  const furthest = (rows: Board[AppHomeColumn]) => rows.flatMap((row) => {
    const other = isRaising(row) ? current.get(row.presale_id) : undefined;
    if (!other) return row;
    return isRaising(other) ? furtherRaise(row, other) : [];
  });
  return { ...read, new: furthest(read.new), graduating: furthest(read.graduating) };
}

/** A filtered result and the live board can straddle a stage change. Never render both copies. */
export function exclusiveLanes(lanes: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>) {
  const inNew = new Map(lanes.new?.map((row) => [boardKey(row), row]));
  const graduated = new Set(lanes.graduated?.map(boardKey));
  const graduating = lanes.graduating?.filter((row) => {
    const other = inNew.get(boardKey(row));
    return !graduated.has(boardKey(row)) && (!other || readStage(row).lifecycle === "migration_ready" || isAsFresh(row, other));
  }) ?? null;
  const bonding = new Set(graduating?.map(boardKey));
  const fresh = lanes.new?.filter((row) => !graduated.has(boardKey(row)) && !bonding.has(boardKey(row))) ?? null;
  return { graduated: lanes.graduated, graduating, new: fresh };
}

/** A live price line from market-cap frames (supply is fixed, so its shape is the price's): one point per `TRAIL_STEP_MS`. */
export type Trail = readonly (readonly [number, number])[];

const RETURN_WINDOW_MS = 30_000;

/** Only resume a sparkline after a valid, at least equally recent observation. */
export function resumedTrail(previous: Trail | undefined, atMs: number, marketCapUsd: string | null, now: number): Trail | undefined {
  const last = previous?.at(-1)?.[0];
  const value = Number(marketCapUsd);
  return last !== undefined && last <= atMs && atMs <= now && now - last <= RETURN_WINDOW_MS &&
    Number.isFinite(value) && value > 0 ? previous : undefined;
}

/** The trail with this frame's point, or the same trail when its newest point is under a step old. */
export function extendTrail(trail: Trail | undefined, atMs: number, marketCapUsd: string | null): Trail | undefined {
  const value = marketCapUsd === null ? NaN : Number(marketCapUsd);
  if (!Number.isFinite(value) || value <= 0) return trail;
  const last = trail?.at(-1);
  if (last && atMs - last[0] < TRAIL_STEP_MS) return trail;
  return [...(trail ?? []), [atMs, value] as const].slice(-TRAIL_POINTS);
}

/** A new launch or migration that entered a lane. */
export type Arrival = Readonly<{
  key: string; column: AppHomeColumn;
  cue?: "spawn" | "graduation" | "milestone" | "activation";
  threshold?: number;
  signal?: AbortSignal;
}>;

/**
 * The arrivals a reader can see: each coin must be in that column's rows as shown (after filters).
 * A coin a filter hides, or one that only moved rank, never glows.
 */
export function visibleArrivals(items: readonly Arrival[], lanes: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>): ReadonlyMap<AppHomeColumn, ReadonlySet<string>> {
  const rows = new Map<AppHomeColumn, Set<string>>();
  for (const item of items) {
    if (!lanes[item.column]?.some((coin) => statKey(coin.coin_type) === item.key)) continue;
    const lane = rows.get(item.column) ?? new Set<string>();
    lane.add(item.key);
    rows.set(item.column, lane);
  }
  return rows;
}

/** The live layer's state on screen: the socket down, the numbers stopped, or live. */
export type StreamHealth = "live" | "stale" | "down";

/**
 * The lane stream's transport health. Waiting for the first lane snapshot does not trigger a retry.
 */
export function laneHealth(state: MarketStreamState | null): StreamHealth {
  if (state === "reconnecting") return "down";
  return state === "stale" ? "stale" : "live";
}

/**
 * The pool fallback's health from each streamed pool's state: `down` when every pool is reconnecting
 * or refused (only the socket does that to all at once), `stale` when any pool's numbers stopped. One
 * pool the relay cannot serve is neither.
 */
export function streamHealth(states: Iterable<MarketStreamState>): StreamHealth {
  let any = false;
  let down = true;
  let stale = false;
  for (const state of states) {
    any = true;
    if (state !== "reconnecting" && state !== "unavailable") down = false;
    if (state === "stale") stale = true;
  }
  if (any && down) return "down";
  return stale ? "stale" : "live";
}

export type PoolCoverage = Readonly<{
  health: StreamHealth;
  livePools: ReadonlySet<string>;
  /** All admitted pools have published a price, and at least one is live. */
  ready: boolean;
  limited: boolean;
}>;

/** One subscription. A fence establishes event order, not a displayed price.
 * A holder-only tick can carry an old cap through mergeStat, so inspect the
 * incoming observation itself. Publish accepted prices with the stats batch. */
export function trackPoolFeed(requested: readonly string[]) {
  const states = new Map<string, MarketStreamState>();
  const missingSince = new Map<string, number>();
  const pending = new Set<string>();
  const priced = new Set<string>();

  function reset(key: string) {
    pending.delete(key);
    priced.delete(key);
    missingSince.delete(key);
  }

  function snapshot(): PoolCoverage {
    const livePools = new Set<string>();
    let waiting = false;
    let limited = false;
    for (const key of requested) {
      const state = states.get(key);
      if (state === "live" && priced.has(key)) livePools.add(key);
      else if (state === "over_budget") limited = true;
      else if (state !== "unavailable") waiting = true;
    }
    return {
      health: streamHealth(states.values()), livePools,
      ready: !waiting && livePools.size > 0,
      limited: !waiting && limited,
    };
  }

  return {
    pool(key: string, state: MarketStreamState) {
      if (state !== "live") reset(key);
      states.set(key, state);
      return snapshot();
    },
    fence(key: string, checkpoint: number, priceMissing?: boolean) {
      reset(key);
      if (priceMissing) missingSince.set(key, checkpoint);
      return snapshot();
    },
    observe(frame: CoinStatsFrame) {
      const cap = frame.market?.market_cap_usd;
      if (cap == null || !Number.isFinite(Number(cap)) || Number(cap) <= 0) return;
      if (frame.checkpoint < (missingSince.get(frame.pool_key) ?? 0)) return;
      pending.add(frame.pool_key);
    },
    publish() {
      for (const key of pending) priced.add(key);
      pending.clear();
      return snapshot();
    },
  };
}

/** A lane coin's stage, for arrivals. */
export function laneStage(coin: HomeLaneCoin): Readonly<{ lifecycle: string | null; progressBps: number | null }> {
  return { lifecycle: coin.s.l ?? (coin.x === "migrated" ? "migrated" : null), progressBps: coin.s.p };
}

/** A graduation counts as an arrival in Graduated this long after it happened. */
export const GRADUATED_ARRIVAL_MS = 60_000;

/** A coin new to the lane: a launch newer than any seen in New, or a graduation under a minute old. */
function joined(lane: AppHomeColumn, coin: HomeLaneCoin, newest: number, nowMs: number): AppHomeColumn | null {
  if (lane === "new" && coin.born !== null && coin.born > newest) return "new";
  if (lane === "graduated" && coin.g !== undefined && nowMs - coin.g < GRADUATED_ARRIVAL_MS) return "graduated";
  return null;
}

/** A coin whose newer numbers moved it to a later column than the one it sits in. */
function movedTo(lane: AppHomeColumn, was: HomeLaneCoin, coin: HomeLaneCoin): AppHomeColumn | null {
  if (coin.s.k <= was.s.k) return null;
  const column = statArrival(laneStage(was), laneStage(coin));
  return column && lane !== column ? column : null;
}

export function arrivalColumn(lane: AppHomeColumn, was: HomeLaneCoin | undefined, coin: HomeLaneCoin, newest: number, nowMs: number) {
  return was ? movedTo(lane, was, coin) : joined(lane, coin, newest, nowMs);
}

/**
 * The arrivals between two views of one lane: a launch newer than any New coin seen (`newest`), a
 * graduation under a minute old, and a live migration. A coin
 * that only joined the top 20 or moved rank is none.
 */
export function laneArrivals(lane: AppHomeColumn, before: HomeLaneView, after: HomeLaneView, newest: number, nowMs: number): readonly Arrival[] {
  const out: Arrival[] = [];
  const old = new Map([...before.coins.values()].map((coin) => [statKey(coin.coin), coin]));
  for (const coin of after.coins.values()) {
    const key = statKey(coin.coin);
    const was = old.get(key);
    const column = arrivalColumn(lane, was, coin, newest, nowMs);
    if (column) out.push({ key, column });
  }
  return out;
}
