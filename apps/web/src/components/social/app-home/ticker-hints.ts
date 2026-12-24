/*
 * Home ticker hints: the market events that take the live trade pill for a moment (a coin crossing a
 * bonding mark, bonding, a launch with a big first buy, a burst of buys, a volume spike, a market cap
 * mark). Everything here is derived in the browser from the lane feed Home already streams, so a hint
 * costs no request. `tickerHintWatch` finds them in committed lane deltas; `offerHints` and
 * `takeHint` keep the pill readable: one hint at a time, spaced out, each event once.
 */
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { homeLaneLaunchId, type HomeLaneCoin, type HomeLaneView } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";

import { homeCoinHref } from "../coin-home/home-model";
import { statKey } from "./app-home-live.ts";
import { openingKind } from "./home-coin-view.ts";

export type { TickerHintKind } from "#web/components/blast-ui/blocks/home/ticker-hint.ts";
import type { TickerHintKind } from "#web/components/blast-ui/blocks/home/ticker-hint.ts";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";

/** One event the ticker can flash. `tier` is the mark crossed: bps, buys or dollars. */
export type TickerHint = Readonly<{
  id: string;
  key: string;
  kind: TickerHintKind;
  tier: number;
  atMs: number;
  coin: Readonly<{ coinType: string; symbol: string; name: string; logo: string | null; href: string; kind?: OpeningCoin["kind"] }>;
}>;

/*
 * Marks, scaled to Blast's market in December 2026: a launch opens near $1.2K market cap and a coin
 * half way up its curve is near $17K, so a few hundred dollars in five minutes is already a crowd.
 */
/** Bonding marks (bps). 90% and bonding itself flash gold, as the rows' rings do. */
export const BONDING_MARKS = [5_000, 7_500, 9_000] as const;
/** Market cap marks (USD). */
export const CAP_MARKS = [5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000] as const;
/** Buys in the last five minutes. */
export const RUSH_MARKS = [5, 10, 25, 50] as const;
/** Volume in the last five minutes (USD). */
export const VOLUME_MARKS = [250, 1_000, 5_000, 25_000] as const;
/** A launch is big when this much (USD) traded within `LAUNCH_WINDOW_MS` of its birth. */
export const LAUNCH_MIN_USD = 100;
export const LAUNCH_WINDOW_MS = 3 * 60_000;

/** A delta older than this is a catch-up, not news (the rows' cues use the same window). */
const FRESH_MS = 15_000;
const TRACKED = 512;

/** Strongest first: a coin with two events in one frame shows the stronger one. */
const PRIORITY: Readonly<Record<TickerHintKind, number>> = { bonded: 6, launch: 5, bonding: 4, cap: 3, rush: 2, volume: 1 };

/** Gold flash: the events the rows also mark in gold. */
export function goldHint(hint: Pick<TickerHint, "kind" | "tier">): boolean {
  return hint.kind === "bonded" || (hint.kind === "bonding" && hint.tier >= 9_000) || (hint.kind === "cap" && hint.tier >= 1_000_000);
}

/** The highest mark `value` has reached (0 for none), or null when the value is not known. */
function markOf(marks: readonly number[], value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return marks.findLast((mark) => value >= mark) ?? 0;
}

/** The higher of two marks, either of which may be unknown. */
function higher(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  return b === null ? a : Math.max(a, b);
}

/**
 * Whether a mark was crossed. Both sides must be known: a figure the feed only now reports (a count
 * the read did not carry) is a catch-up on where the coin already was, not news.
 */
function rose(was: number | null, next: number | null): next is number {
  return was !== null && next !== null && next > was;
}

function usdOf(text: string | null | undefined): number | null {
  if (text == null) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** The coin's five-minute volume, or zero once the window has rolled past its last trade. */
function volume5m(coin: HomeLaneCoin, now: number): number | null {
  const until = coin.s.wu?.["5m"];
  if (until !== undefined && until > 0 && until < now) return 0;
  return usdOf(coin.s.w["5m"]?.[0]);
}

/** Buys in the last five minutes, when they were counted recently enough to say "now". */
function buys5m(coin: HomeLaneCoin, now: number): number | null {
  const at = coin.s.nt;
  if (at === undefined || now - at > 5 * 60_000) return null;
  return coin.s.n?.["5m"]?.[0] ?? null;
}

/** Whether the coin's curve has completed, or null when the feed reports neither its stage nor its progress. */
function bonded(coin: HomeLaneCoin): boolean | null {
  const { l, p } = coin.s;
  if (l === "migration_ready" || l === "migrated") return true;
  if (coin.cl !== null && p !== null) return p >= 10_000;
  return l === null ? null : false;
}

/** Either known completion wins; unknown stays unknown. */
function either(a: boolean | null, b: boolean | null): boolean | null {
  return a === true || b === true ? true : a ?? b;
}

/** Each mark a coin has reached; null where the feed has not reported the figure. */
/** Which of a live frame's figures are news: prices and volume (`s.t`), buy counts (`s.nt`). */
type Fresh = Readonly<{ market: boolean; counts: boolean }>;

type Seen = { k: number; t: number; bond: number | null; bonded: boolean | null; cap: number | null; rush: number | null; volume: number | null; launchOpen: boolean };

function seenOf(coin: HomeLaneCoin, now: number, launchOpen: boolean): Seen {
  const curve = coin.cl !== null && coin.s.l !== "migrated";
  return {
    k: coin.s.k,
    t: coin.s.t,
    bond: curve ? markOf(BONDING_MARKS, coin.s.p) : 0,
    bonded: bonded(coin),
    cap: markOf(CAP_MARKS, usdOf(coin.s.m)),
    rush: markOf(RUSH_MARKS, buys5m(coin, now)),
    volume: markOf(VOLUME_MARKS, volume5m(coin, now)),
    launchOpen,
  };
}

function hintCoin(coin: HomeLaneCoin): TickerHint["coin"] {
  const href = homeCoinHref({ presale_id: coin.sale ?? null, launch_id: homeLaneLaunchId(coin), coin_type: coin.coin }) ?? coinPagePath(coin.coin);
  const kind = openingKind({ venue: coin.venue, lifecycle: coin.x, presale_id: coin.sale ?? null });
  return { coinType: coin.coin, symbol: coin.sym, name: coin.name, logo: coin.icon ?? null, href, kind };
}

/** Where a coin stands after a frame that cannot raise hints: the marks already passed stay passed. */
function baseline(was: Seen | undefined, next: Seen): Seen {
  if (!was) return next;
  return { ...next, bond: higher(was.bond, next.bond), cap: higher(was.cap, next.cap), bonded: either(was.bonded, next.bonded), launchOpen: was.launchOpen && next.launchOpen };
}

/** The marks a fresh frame crossed: bonded or a bonding mark, then market cap, buys and volume. */
function crossed(was: Seen, next: Seen, fresh: Fresh, make: (kind: TickerHintKind, tier: number, occurrence?: number) => TickerHint): TickerHint[] {
  const hints: TickerHint[] = [];
  if (fresh.market) {
    // Like `rose`, completion is news only when the coin was known not to have completed.
    if (next.bonded === true && was.bonded === false) hints.push(make("bonded", 10_000));
    else if (rose(was.bond, next.bond)) hints.push(make("bonding", next.bond));
    if (rose(was.cap, next.cap)) hints.push(make("cap", next.cap));
  }
  // A five-minute mark can be crossed again once the window cools; the checkpoint names each crossing.
  if (fresh.counts && rose(was.rush, next.rush)) hints.push(make("rush", next.rush, next.k));
  if (fresh.market && rose(was.volume, next.volume)) hints.push(make("volume", next.volume, next.k));
  return hints;
}

/** Where a coin stands after a live frame. The five-minute marks follow the window down, so a coin that cools and heats again is news again. */
function settle(was: Seen, next: Seen, fresh: Fresh, launchOpen: boolean): Seen {
  return {
    k: next.k, t: next.t,
    bond: higher(was.bond, next.bond), bonded: either(was.bonded, next.bonded), cap: higher(was.cap, next.cap),
    rush: fresh.counts || rose(next.rush, was.rush) ? next.rush : was.rush,
    volume: fresh.market || rose(next.volume, was.volume) ? next.volume : was.volume,
    launchOpen,
  };
}

/**
 * Finds hints in one lane frame. Like the rows' cues (`lane-motion.ts`), only deltas received during one
 * uninterrupted, visible subscription (`since` not null) can raise one, and a baseline (a snapshot, a
 * coin first seen, a frame while hidden) only records where each coin stands, so opening Home never
 * replays what already happened. Bonding and market cap marks fire once per coin; the five-minute marks
 * re-arm once the window cools below them. A launch is the exception to the baseline: a coin born in the
 * last few minutes that arrives in New by a live delta can be one.
 */
export function tickerHintWatch() {
  const seen = new Map<string, Seen>();
  function remember(key: string, value: Seen) {
    seen.delete(key);
    seen.set(key, value);
    if (seen.size > TRACKED) seen.delete(seen.keys().next().value!);
  }
  function step(lane: AppHomeColumn, coin: HomeLaneCoin, live: boolean, since: number, now: number): TickerHint[] {
    const key = statKey(coin.coin);
    const was = seen.get(key);
    if (was && older(coin, was)) return [];
    const next = seenOf(coin, now, launchOpen(coin, was, lane === "new" && live, now));
    const current = live && observedNow(coin.s.t, since, now);
    // A launch needs figures observed during this subscription too, so a reconnect never replays one.
    const launch = next.launchOpen && current ? launchHint(coin, key, now) : null;
    if (!was || !live) {
      remember(key, { ...baseline(was, next), launchOpen: next.launchOpen && !launch });
      return launch ? [launch] : [];
    }
    // Buy counts carry their own time (`nt`): a count can be news in a frame whose prices are not.
    const fresh: Fresh = { market: current, counts: coin.s.nt !== undefined && observedNow(coin.s.nt, since, now) };
    remember(key, settle(was, next, fresh, next.launchOpen && !launch));
    const hints = crossed(was, next, fresh, hintMaker(coin, key, now));
    return launch ? [...hints, launch] : hints;
  }
  return (lane: AppHomeColumn, before: HomeLaneView | undefined, after: HomeLaneView, since: number | null, now: number): TickerHint[] => {
    const live = before !== undefined && since !== null;
    const placed = new Set(Object.values(after.order).flat());
    // A coin with no place in the lane is news only as a launch: a paid one stands there for its live figures.
    return [...after.coins].flatMap(([i, coin]) => step(lane, coin, live, since ?? 0, now).filter(({ kind }) => placed.has(i) || kind === "launch"));
  };
}

/** Whether a coin may still be a launch: born in the last few minutes, and first seen arriving in New live. */
function launchOpen(coin: HomeLaneCoin, was: Seen | undefined, arrivedLive: boolean, now: number): boolean {
  const young = coin.born !== null && now - coin.born < LAUNCH_WINDOW_MS;
  return young && (was ? was.launchOpen : arrivedLive);
}

/** A figure observed at `at` during this subscription, recently enough to be news. */
function observedNow(at: number, since: number, now: number): boolean {
  return at >= Math.max(since, now - FRESH_MS) && at <= now + 1_000;
}

/** A coin can sit in two lanes; an older copy of its figures (as `mergeLaneCoinStats` orders them) is not news and must not re-arm a mark. */
function older(coin: HomeLaneCoin, was: Seen): boolean {
  return coin.s.k < was.k || (coin.s.k === was.k && coin.s.t < was.t);
}

/** One-time marks keep one id; a five-minute crossing adds its checkpoint, so each crossing is its own event. */
function hintMaker(coin: HomeLaneCoin, key: string, now: number) {
  return (kind: TickerHintKind, tier: number, occurrence?: number): TickerHint => ({
    id: occurrence === undefined ? `${key}:${kind}:${tier}` : `${key}:${kind}:${tier}:${occurrence}`,
    key, kind, tier, atMs: now, coin: hintCoin(coin),
  });
}

function launchHint(coin: HomeLaneCoin, key: string, now: number): TickerHint | null {
  const bought = volume5m(coin, now);
  if (bought === null || bought < LAUNCH_MIN_USD) return null;
  // The tier is the dollars bought, rounded down to a whole dollar, for the line to say.
  return { id: `${key}:launch`, key, kind: "launch", tier: Math.floor(bought), atMs: now, coin: hintCoin(coin) };
}

/** The pill's spacing rules. */
export const HINT_RULES = {
  /** At least this long between two hints starting, so trades keep most of the pill. */
  gapMs: 12_000,
  /** One coin flashes at most once a minute; bonding is the exception. */
  coinGapMs: 60_000,
  /** A queued hint older than this is stale and goes. */
  staleMs: 30_000,
  /** At most this many wait. */
  queue: 3,
} as const;

export type HintQueue = Readonly<{
  queue: readonly TickerHint[];
  /** When the last hint went on screen. */
  lastAt: number;
  /** When each coin last flashed. */
  coins: ReadonlyMap<string, number>;
  /** Every hint id already queued or shown, so an event never repeats. */
  ids: ReadonlySet<string>;
}>;

export const EMPTY_HINTS: HintQueue = { queue: [], lastAt: -Infinity, coins: new Map(), ids: new Set() };

/** Stronger kind first, then the higher mark of one kind (90% over 50%), then the earlier. */
function order(a: TickerHint, b: TickerHint) {
  return PRIORITY[b.kind] - PRIORITY[a.kind] || (a.kind === b.kind ? b.tier - a.tier : 0) || a.atMs - b.atMs;
}

/** Queues new hints: each id once, one per coin (the strongest), the coin's minute respected, the queue short. */
export function offerHints(state: HintQueue, hints: readonly TickerHint[], now: number): HintQueue {
  if (!hints.length) return state;
  const ids = new Set(state.ids);
  // A stale entry can no longer show, so it must not outrank a fresh hint for its coin.
  let queue = state.queue.filter((each) => now - each.atMs <= HINT_RULES.staleMs);
  for (const hint of [...hints].sort(order)) {
    if (ids.has(hint.id)) continue;
    ids.add(hint.id);
    const last = state.coins.get(hint.key);
    if (last !== undefined && now - last < HINT_RULES.coinGapMs && hint.kind !== "bonded") continue;
    const same = queue.find((each) => each.key === hint.key);
    if (same && order(same, hint) <= 0) continue;
    queue = queue.filter((each) => each.key !== hint.key);
    queue.push(hint);
  }
  queue = queue.filter((each) => now - each.atMs <= HINT_RULES.staleMs).sort(order).slice(0, HINT_RULES.queue);
  for (const id of ids) {
    if (ids.size <= 2_048) break;
    ids.delete(id);
  }
  return { ...state, queue, ids };
}

/**
 * The next hint to show, if one may start now. `wait` is when to ask again (ms), or null when nothing
 * is queued.
 */
export function takeHint(state: HintQueue, now: number): Readonly<{ state: HintQueue; hint: TickerHint | null; wait: number | null }> {
  const queue = state.queue.filter((each) => now - each.atMs <= HINT_RULES.staleMs);
  if (!queue.length) return { state: queue.length === state.queue.length ? state : { ...state, queue }, hint: null, wait: null };
  const ready = state.lastAt + HINT_RULES.gapMs;
  if (now < ready) return { state: { ...state, queue }, hint: null, wait: ready - now };
  const [hint, ...rest] = queue;
  const coins = new Map(state.coins);
  coins.set(hint!.key, now);
  if (coins.size > TRACKED) coins.delete(coins.keys().next().value!);
  return { state: { ...state, queue: rest, lastAt: now, coins }, hint: hint!, wait: rest.length ? HINT_RULES.gapMs : null };
}
