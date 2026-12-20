import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";
import { z } from "zod";
import { socialCountSchema } from "@blast/core/modules/social/contracts/primitives.ts";

import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import {
  HOME_AGE_MS,
  HOME_DEFAULT_QUERY,
  HOME_DEX_SWAPS_PARAM,
  HOME_PAGE_LAST,
  HOME_PAGE_MAX,
  HOME_MIN_PARTICIPANTS_MAX,
  HOME_WINDOW_MS,
  isHomeAge,
  isHomeSort,
  isHomeStage,
  isHomeTrendingWindow,
  isTrendingSort,
  type HomeActivity,
  type HomeQuery,
  type HomeSort,
  type HomeTrendingWindow,
} from "@blast/core/modules/social/contracts/home.ts";
import { promotedOrder, promotionsToLift, PROMOTED_TOP, PROMOTION_SPOTS } from "@blast/core/modules/social/contracts/promotions.ts";
import { decodeCursor, encodeCursor, invalidCursor } from "@blast/server/modules/social/home/codec.ts";

/**
 * Discover's ranking: deterministic, rule-based, and every input a number
 * the page itself shows. No learned weights, no confidence, no hidden
 * cohort.
 *
 * **Candidate universe.** Shown migrated presales, standalone launch vault
 * coins and the tracked pool catalog (`HOME_DISCOVER_COIN_SOURCES`); on
 * `stage=almost` (Graduating), only the live bonding curves and
 * those ready to migrate, the ones traded in the last 24 hours first, then
 * nearest their target, at most `HOME_CLOSEST_CURVES`
 * (`homeClosestCurveSources`); on `stage=new`, only the
 * newest `HOME_NEW_LIMIT` coins launched in the last 7 days, live curves
 * included (`homeNewCoinSources`), dust kept. The others less the
 * Blast dust (`HOME_DUST_USD`): a Blast coin whose raise (a presale's, or a
 * curve's graduation target) or market cap is under $1,000. Catalog coins
 * are never dust. Trending with `presales=1` also ranks presales not trading
 * yet (upcoming, live, ended or funded; never cancelled or test-SUI) on the
 * same 0–100 score through `saleSlots`; their dust test reads the raise
 * target, and a target of 0 is never dust. It also lists the live bonding
 * curves with a buy or sell in the window (`homeTrendingCoinSources`),
 * scored and dust-tested like every other coin.
 *
 * **Inputs**, all over the chosen window:
 * - `breadth`: distinct participants (accounts and unlinked wallets, each
 *   once). One actor is one, whatever it did: a whale is never breadth.
 * - `volume`: the Volume column's priced dollars (DEX pools included when
 *   the read asks for them; net inflow never includes DEX pools, so a coin
 *   with only DEX trades scores on volume, freshness and holders).
 * - net inflow: priced dollars bought and committed, less dollars sold, 0
 *   when negative. Claims are not money in. Buying and selling in a loop adds
 *   volume but no net inflow.
 * - new holders: blast-infra's holder count now, less its last count at or
 *   before the window's start, 0 when negative. A coin launched inside the
 *   window starts from none; any other coin without both counts gains 0.
 * - freshness: how little of the window has passed since the latest event.
 * - `holders`: blast-infra's holder count now, or 0 without one.
 * - `activity`: confirmed events, capped at three per participant
 *   (`min(events, 3 × breadth)`); a Volume tie-break, not a Relevant input.
 * - `recency`: 2 when the latest event is within a tenth of the window
 *   (6 min of an hour, 2.4 h of a day), 1 within half of it, else 0; a
 *   Volume tie-break.
 *
 * **Relevant score** (shown as Trending), out of 100 (stored ×100 as an integer):
 * `30 × breadth + 20 × net inflow + 15 × volume + 15 × new holders
 * + 15 × freshness + 5 × holders`, each input scaled 0–1 on a log curve
 * that stops at its cap (`RELEVANCE_CAPS`), so neither one wallet's churn
 * nor one large order can lead. Breadth weighs most: many people beat big
 * money. Money that stays and people who stay come next, so churn ranks
 * below real buying. Freshness falls from 1 for a trade this
 * minute to 0 at the window's start, on a clock that ticks once a minute. Missing data is 0.
 * Selling counts as participation and volume; only net inflow treats it as
 * money out.
 *
 * **Idle coins.** A coin with no participants and no dollars in the window
 * ranks after every active one, by market value: FDV (a coin without one
 * last), then holders. A dead $3 coin never sits above a $200K coin.
 *
 * **Ties** break by the latest event (newest first), then by coin type
 * (bytewise), so two reads of the same data give one order.
 *
 * **Other sorts.** `trending`: the Volume column's priced dollars in the window, then breadth, then activity, then recency,
 * then (for idle coins, which tie on all of those) FDV and holders, same
 * ties. `newest`: launch time (newest first), then coin type.
 * `progress`: curves still filling by progress (basis points, highest
 * first), every other coin after them by market cap. On Closest to
 * graduating the curves traded in the last 24 hours lead (`recentlyTraded`),
 * so a dormant curve never tops a live one. `market_cap`: market
 * cap, highest first, a coin without one last. `last_trade`: the window's
 * newest buy or sell first, coins without one after by launch time. Each
 * breaks ties by coin type.
 *
 * **Stages.** `almost` keeps curves still filling with a known progress,
 * however far along, and curves ready to migrate; `graduated`
 * keeps coins that graduated on Blast (migrated sales and curves, V1 coins),
 * never an ecosystem coin; `all`
 * keeps every candidate, which has no curve still filling except Trending's
 * traded ones; `new` keeps every candidate of its own base, which `age`
 * narrows.
 *
 * **Why shown vs why ranked.** Every coin carries `rank.why`: the inputs in
 * words ("4 participants · 8 trades in the last 24h"; a standalone vault coin
 * adds "in its pool", the only place its trades are counted); a coin with
 * nothing in the window says so.
 */

/**
 * A sale counts trades on every venue and route. A standalone vault counts
 * trades in its registered pool. A catalog coin reports available indexed
 * events with partial coverage.
 */
export type TradeCoverage = "every_venue" | "own_pool" | "indexed";

export type RankInputs = Readonly<{ breadth: number; activity: number; recency: number; /** The window's priced dollars (Trending's first key). */ volume: number }>;

/** The window's priced dollars across every direction, as a number for ordering (the row's figure is `volumeText`). */
export function volumeOf(activity: Pick<HomeActivity, "bought" | "sold" | "committed">): number {
  return [...activity.bought, ...activity.sold, ...activity.committed].reduce((sum, amount) => sum + (amount.usd === null ? 0 : Number(amount.usd)), 0);
}

/** How much of the window had passed since the latest event, as the recency step. */
export function recencyOf(latestMs: number | null, window: HomeTrendingWindow, toMs: number): number {
  if (latestMs === null) return 0;
  const age = toMs - latestMs;
  const span = HOME_WINDOW_MS[window];
  if (age <= span / 10) return 2;
  if (age <= span / 2) return 1;
  return 0;
}

/** The rank's inputs of a window (`volume` from the counts row's sum, or the activity's totals). */
export function rankInputs(activity: Pick<HomeActivity, "participants" | "events" | "latest_ms" | "to_ms"> & Readonly<{ window: HomeTrendingWindow; volume_usd?: string | number | null }>): RankInputs {
  const breadth = Math.max(0, activity.participants);
  return {
    breadth,
    activity: Math.min(Math.max(0, activity.events), 3 * breadth),
    recency: recencyOf(activity.latest_ms, activity.window, activity.to_ms),
    volume: Math.max(0, Number(activity.volume_usd ?? 0)) || 0,
  };
}

/** A Blast coin whose raise (a presale's, or a curve's graduation target) or market cap is under this, in USD, stays off Home. */
export const HOME_DUST_USD = 1_000;

/** Relevant's weights, out of 100: who joined counts most, then money that stayed, then dollars, new holders and how recent, then how widely held. */
export const RELEVANCE_WEIGHTS = { breadth: 30, netInflow: 20, volume: 15, newHolders: 15, freshness: 15, holders: 5 } as const;
/** Where each input stops adding: past these, more of the same no longer lifts a coin. */
/**
 * The `1h` and `24h` caps are the documented ones. The `1m`, `5m` and `6h` caps are
 * ours: each lies on the log line through its `1h` and `24h` caps
 * (`cap1h × (cap24h / cap1h) ^ (ln(span / 1h) / ln 24)`, rounded), so a
 * shorter window saturates sooner without one rule per window.
 */
export const RELEVANCE_CAPS = {
  breadth: { "1m": 1, "5m": 3, "1h": 10, "6h": 25, "24h": 50 },
  netInflow: { "1m": 51, "5m": 165, "1h": 1_000, "6h": 3_660, "24h": 10_000 },
  volume: { "1m": 103, "5m": 330, "1h": 2_000, "6h": 7_330, "24h": 20_000 },
  newHolders: { "1m": 1, "5m": 3, "1h": 10, "6h": 25, "24h": 50 },
  holders: 1_000,
} as const satisfies Readonly<{
  breadth: Record<HomeTrendingWindow, number>; netInflow: Record<HomeTrendingWindow, number>; volume: Record<HomeTrendingWindow, number>;
  newHolders: Record<HomeTrendingWindow, number>; holders: number;
}>;

const MINUTE_MS = 60_000;
const saturating = (value: number, cap: number) => Math.log1p(Math.min(cap, Math.max(0, value))) / Math.log1p(cap);

type RelevanceSlot = keyof typeof RELEVANCE_WEIGHTS;
/** Each Relevant input scaled 0–1, before its weight. */
export type RelevanceSlots = Readonly<Record<RelevanceSlot, number>>;
const SLOTS = Object.keys(RELEVANCE_WEIGHTS) as readonly RelevanceSlot[];

/** The clock moves in whole minutes, the same step for every coin: scores hold still within a minute and never swap order on their own. */
const minuteClock = (toMs: number) => Math.ceil(toMs / MINUTE_MS) * MINUTE_MS;

/** The Relevant inputs of a candidate, each scaled 0–1 on its capped log curve. */
export function relevanceSlots(
  candidate: Readonly<{ inputs: Pick<RankInputs, "breadth" | "volume">; latestMs: number | null; holders?: number | null; netInflow?: number | null; newHolders?: number | null }>,
  window: HomeTrendingWindow,
  toMs: number,
): RelevanceSlots {
  const { inputs, latestMs, holders, netInflow, newHolders } = candidate;
  // It rounds up, so a trade this minute is never later than the clock (the clamp only catches clock skew).
  const nowMs = minuteClock(toMs);
  return {
    breadth: saturating(inputs.breadth, RELEVANCE_CAPS.breadth[window]),
    netInflow: saturating(netInflow ?? 0, RELEVANCE_CAPS.netInflow[window]),
    volume: saturating(inputs.volume, RELEVANCE_CAPS.volume[window]),
    newHolders: saturating(newHolders ?? 0, RELEVANCE_CAPS.newHolders[window]),
    freshness: latestMs === null ? 0 : Math.min(1, Math.max(0, 1 - (nowMs - latestMs) / HOME_WINDOW_MS[window])),
    holders: saturating(holders ?? 0, RELEVANCE_CAPS.holders),
  };
}

/** The weighted sum of the slots, ×100 and rounded so cursors carry an integer. */
export const scoreOfSlots = (slots: RelevanceSlots) => Math.round(SLOTS.reduce((sum, slot) => sum + RELEVANCE_WEIGHTS[slot] * slots[slot], 0) * 100);

/** The Relevant score (see the ranking notes above), ×100 and rounded so cursors carry an integer. */
export function relevanceScore(
  candidate: Parameters<typeof relevanceSlots>[0],
  window: HomeTrendingWindow,
  toMs: number,
): number {
  return scoreOfSlots(relevanceSlots(candidate, window, toMs));
}

/**
 * A presale that is not trading yet, as Trending scores it (`presales=1`):
 * its schedule, its commits in the window and its savers (accounts with a
 * verified X link that have the sale saved; a view of counts, never ids).
 */
export type SaleTraction = Readonly<{
  /** The scheduled opening; null while the sale has no schedule (Pending, or a start of 0). */
  startMs: number | null;
  /** Distinct committers and committed USD in the window; claims never count. */
  committers: number;
  committedUsd: number;
  latestCommitMs: number | null;
  /** Everyone who ever committed. */
  allCommitters: number;
  /** Savers now, and savers gained in the window (the database clock's last hour or day). */
  savers: number;
  saversGained: number;
}>;

const HOUR_MS = 3_600_000;
/** How long before its opening a saved sale climbs, and how long after it its savers fade out. */
export const SALE_RAMP_MS = 24 * HOUR_MS;

/**
 * An upcoming sale's slots. Savers are a stock, so they use the 24 h caps
 * in either window, and only inside the opens-soon ramp: a far-out or
 * unscheduled sale scores the savers it gained in the window, nothing else.
 * The ramp needs a saver, so an unsaved spam sale stays idle. No save-based
 * freshness: unsaving and saving again would keep a sale fresh forever.
 */
function upcomingSlots(sale: Pick<SaleTraction, "savers" | "saversGained">, opensInMs: number | null, window: HomeTrendingWindow): RelevanceSlots {
  const ramp = sale.savers > 0 && opensInMs !== null ? Math.min(1, Math.max(0, 1 - opensInMs / SALE_RAMP_MS)) : 0;
  const gained = { breadth: saturating(sale.saversGained, RELEVANCE_CAPS.breadth[window]), newHolders: saturating(sale.saversGained, RELEVANCE_CAPS.newHolders[window]) };
  if (ramp === 0) return { ...gained, netInflow: 0, volume: 0, freshness: 0, holders: 0 };
  return {
    breadth: saturating(sale.savers, RELEVANCE_CAPS.breadth["24h"]),
    netInflow: saturating(sale.savers, RELEVANCE_CAPS.breadth["24h"]),
    volume: ramp,
    newHolders: gained.newHolders,
    freshness: ramp,
    holders: saturating(sale.savers, RELEVANCE_CAPS.holders),
  };
}

/**
 * A presale's Relevant slots, on the same weights and caps as a coin's.
 *
 * | Slot | Live, ended or funded sale | Upcoming sale |
 * |---|---|---|
 * | People | committers in the window | savers now (inside the ramp), else savers gained |
 * | Net inflow | committed USD | savers now (inside the ramp) |
 * | Volume | committed USD | opens soon: `1 − hours to open / 24` |
 * | New holders | committers in the window | savers gained in the window |
 * | Freshness | latest commit, or the opening itself | opens soon |
 * | Holders | all-time committers | savers now (inside the ramp) |
 *
 * No cliff at the opening: for 24 h after it each slot is the larger of its
 * live value and its value just before the opening, faded linearly to 0, so
 * nobody counts twice and the score just after equals the score just before.
 */
export function saleSlots(sale: SaleTraction, window: HomeTrendingWindow, toMs: number): RelevanceSlots {
  const nowMs = minuteClock(toMs);
  if (sale.startMs === null || sale.startMs > nowMs) return upcomingSlots(sale, sale.startMs === null ? null : sale.startMs - nowMs, window);
  // The opening is fresh only for a sale someone saved or backed, so a sale nobody wants stays idle when it opens.
  const latestMs = sale.latestCommitMs !== null ? Math.max(sale.latestCommitMs, sale.startMs) : sale.savers > 0 || sale.allCommitters > 0 ? sale.startMs : null;
  const live = relevanceSlots({
    inputs: { breadth: sale.committers, volume: sale.committedUsd }, latestMs, holders: sale.allCommitters, netInflow: sale.committedUsd, newHolders: sale.committers,
  }, window, toMs);
  const fade = Math.max(0, 1 - (nowMs - sale.startMs) / SALE_RAMP_MS);
  if (fade === 0) return live;
  const opening = upcomingSlots(sale, 0, window);
  return Object.fromEntries(SLOTS.map((slot) => [slot, Math.max(live[slot], fade * opening[slot])])) as RelevanceSlots;
}

/** A sale is idle when nothing but its all-time committers lifts it: no window activity, no savers gained, no ramp and no fading opening. */
export const saleIsIdle = (slots: RelevanceSlots) => SLOTS.every((slot) => slot === "holders" || slots[slot] === 0);

/** "in 3h", "in 45m", "in 2d", "in <1m". */
function untilText(ms: number): string {
  if (ms < MINUTE_MS) return "<1m";
  if (ms < HOUR_MS) return `${Math.floor(ms / MINUTE_MS)}m`;
  if (ms < 48 * HOUR_MS) return `${Math.floor(ms / HOUR_MS)}h`;
  return `${Math.floor(ms / (24 * HOUR_MS))}d`;
}

/** An upcoming sale's why: "12 saved · opens in 3h", or "not scheduled" without a start. */
export function upcomingSaleWhy(savers: number, startMs: number | null, toMs: number): string {
  const opens = startMs === null ? "not scheduled" : `opens in ${untilText(Math.max(0, startMs - toMs))}`;
  return `${savers.toLocaleString("en-US")} saved · ${opens}`;
}

const WINDOW_WORDS: Readonly<Record<HomeTrendingWindow, string>> = { "1m": "last minute", "5m": "last 5m", "1h": "last hour", "6h": "last 6h", "24h": "last 24h" };

/**
 * "4 participants · 8 trades in the last 24h", or the honest empty line. A
 * standalone vault coin's line ends "in its pool": its trades elsewhere are
 * not counted. Catalog coins describe the indexed events we have.
 */
export function whyShown(activity: Pick<HomeActivity, "participants" | "events" | "sellers" | "buyers" | "backers" | "claimers" | "window">, coverage: TradeCoverage): string {
  const window = WINDOW_WORDS[activity.window];
  const where = coverage === "own_pool" ? " in its pool" : "";
  const indexed = coverage === "indexed" ? "indexed " : "";
  if (activity.participants === 0) return `No ${indexed}activity in the ${window}${where}`;
  const people = `${activity.participants.toLocaleString("en-US")} participant${activity.participants === 1 ? "" : "s"}`;
  const market = activity.buyers + activity.sellers + activity.claimers > 0;
  const noun = !market && activity.backers > 0 ? "commitment" : activity.backers + activity.claimers === 0 ? "trade" : "event";
  const trades = `${activity.events.toLocaleString("en-US")} ${indexed}${noun}${activity.events === 1 ? "" : "s"}`;
  const sold = activity.sellers > 0 ? ` · ${activity.sellers.toLocaleString("en-US")} sold` : "";
  return `${people} · ${trades}${sold} in the ${window}${where}`;
}

/** What the orders compare: every candidate carries these (`holders`: blast-infra's count now, `fdvUsd`: its FDV now; null without one). */
export type Rankable = Readonly<{
  coinType: string; score: number; inputs: RankInputs; latestMs: number | null; launchedMs: number | null; holders?: number | null; fdvUsd?: number | null;
  /** A curve still filling: its progress in basis points; null for any other coin, or while its target is unknown. */
  progressBps?: number | null;
  /** Market cap now in USD; null when unknown. */
  marketCapUsd?: number | null;
  /** The window's newest buy or sell; null without one. */
  lastTradeMs?: number | null;
  /** A Graduating curve with a buy or sell in the last 24 hours, whatever the window; unset on every other coin. */
  recentlyTraded?: boolean;
  /** Set for a presale not trading yet (`saleIsIdle`); a coin's idleness follows from its inputs. */
  idle?: boolean;
}>;

const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const newestFirst = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1);
const mostFirst = (a: number | null | undefined, b: number | null | undefined) => (b ?? -1) - (a ?? -1);

/** No participants and no dollars in the window (a presale not trading yet says so itself: savers and its schedule count too). */
export const isIdle = (candidate: Pick<Rankable, "inputs" | "idle">) => candidate.idle ?? (candidate.inputs.breadth === 0 && candidate.inputs.volume === 0);

/** Market value: FDV first, then holders, a coin without either last. */
const byValue = (a: Rankable, b: Rankable) => mostFirst(a.fdvUsd, b.fdvUsd) || mostFirst(a.holders, b.holders);

/** The comparator of a sort: a total order over every candidate. */
export function homeOrder(sort: HomeSort): (a: Rankable, b: Rankable) => number {
  switch (sort) {
    case "relevant":
      // Active coins by score; idle ones after them by market value (a holder-only score would put dust above real coins).
      return (a, b) => Number(isIdle(a)) - Number(isIdle(b))
        || (isIdle(a) ? byValue(a, b) : b.score - a.score)
        || newestFirst(a.latestMs, b.latestMs) || newestFirst(a.launchedMs, b.launchedMs) || text(a.coinType, b.coinType);
    case "trending":
      // The most dollars moved in the window first (the owner's "trending means volume"); breadth breaks ties, so one wallet's churn ranks below many people's.
      return (a, b) =>
        b.inputs.volume - a.inputs.volume || b.inputs.breadth - a.inputs.breadth || b.inputs.activity - a.inputs.activity || b.inputs.recency - a.inputs.recency
        || byValue(a, b) || newestFirst(a.latestMs, b.latestMs) || text(a.coinType, b.coinType);
    case "newest":
      return (a, b) => newestFirst(a.launchedMs, b.launchedMs) || text(a.coinType, b.coinType);
    case "held":
      // The most holders first, a coin without a count last; the window's dollars, then the newest launch, break ties.
      return (a, b) => (b.holders ?? -1) - (a.holders ?? -1) || b.inputs.volume - a.inputs.volume
        || newestFirst(a.launchedMs, b.launchedMs) || text(a.coinType, b.coinType);
    case "progress":
      // A percent, never atoms: a SUI curve and a USDC curve compare fairly.
      return (a, b) => Number(Boolean(b.recentlyTraded)) - Number(Boolean(a.recentlyTraded))
        || mostFirst(a.progressBps, b.progressBps) || mostFirst(a.marketCapUsd, b.marketCapUsd) || text(a.coinType, b.coinType);
    case "market_cap":
      return (a, b) => mostFirst(a.marketCapUsd, b.marketCapUsd) || text(a.coinType, b.coinType);
    case "last_trade":
      return (a, b) => newestFirst(a.lastTradeMs ?? null, b.lastTradeMs ?? null) || newestFirst(a.launchedMs, b.launchedMs) || text(a.coinType, b.coinType);
  }
}

/**
 * Whether a candidate has data on its sort's keys. Each order puts the
 * candidates without it last, so the ones with it are a prefix: Trending's
 * window dollars, breadth, activity or recency; New's launch time; Relevant's
 * activity, or for an idle coin its FDV or a holder; Most held's holder count;
 * progress, market cap and last trade their own value.
 */
export function hasSortData(sort: HomeSort, candidate: Rankable): boolean {
  switch (sort) {
    case "trending":
      return candidate.inputs.volume > 0 || candidate.inputs.breadth > 0 || candidate.inputs.activity > 0 || candidate.inputs.recency > 0;
    case "newest":
      return candidate.launchedMs !== null;
    case "relevant":
      return !isIdle(candidate) || candidate.fdvUsd != null || (candidate.holders ?? 0) > 0;
    case "held":
      return candidate.holders != null;
    case "progress":
      return candidate.progressBps != null;
    case "market_cap":
      return candidate.marketCapUsd != null;
    case "last_trade":
      return candidate.lastTradeMs != null;
  }
}

/** A keyset position in a sort's order: the last candidate of the previous page. */
export type HomeCursor = Readonly<{
  sort: HomeSort; coinType: string; score: number; breadth: number; activity: number; recency: number; volume: number; latestMs: number | null; launchedMs: number | null;
  holders?: number | null; fdvUsd?: number | null; progressBps?: number | null; marketCapUsd?: number | null; lastTradeMs?: number | null;
  /** Whether the position is idle (version 6); older cursors derive it from breadth and volume. */
  idle?: boolean;
  /** Whether the position is a curve traded in the last 24 hours (version 7); older cursors read false. */
  recentlyTraded?: boolean;
}>;

/**
 * Version 7 adds the recently traded bit (Graduating's first
 * group). Version 6 adds the idle bit (a presale opening soon can be active with no
 * participants); version 5 added progress, market cap and the last trade (their orders);
 * version 4 added the FDV (idle coins' order); version 3 the holder count
 * (`held`). Older cursors read with the missing fields null.
 */
const VERSION = 7;
const VERSION_WITHOUT_RECENT = 6;
const VERSION_WITHOUT_IDLE = 5;
const VERSION_WITHOUT_PROGRESS = 4;
const VERSION_WITHOUT_FDV = 3;
const VERSION_WITHOUT_HOLDERS = 2;

/**
 * Version 5 when the idle bit is what its inputs imply (every coin), so a pod
 * still on version 5 reads it during a rollout or after a rollback; version 6
 * only for a sale whose idleness differs; version 7 only for a recently
 * traded curve.
 */
export function encodeHomeCursor(position: HomeCursor): string {
  const fields = [position.sort, position.coinType, position.score, position.breadth, position.activity, position.recency, position.volume, position.latestMs, position.launchedMs, position.holders ?? null, position.fdvUsd ?? null,
    position.progressBps ?? null, position.marketCapUsd ?? null, position.lastTradeMs ?? null];
  const derived = position.breadth === 0 && position.volume === 0;
  const idle = position.idle ?? derived;
  if (position.recentlyTraded) return encodeCursor("discover", [VERSION, ...fields, idle, true]);
  return idle === derived
    ? encodeCursor("discover", [VERSION_WITHOUT_IDLE, ...fields])
    : encodeCursor("discover", [VERSION_WITHOUT_RECENT, ...fields, idle]);
}

/** The position a cursor names; `invalid_parameter` (`cursor`) for anything `encodeHomeCursor` did not produce, or for another sort. */
export function decodeHomeCursor(cursor: string, sort: HomeSort): HomeCursor {
  const common = [
    z.literal(sort), z.string().min(1).max(300),
    socialCountSchema, socialCountSchema, socialCountSchema, socialCountSchema,
    z.number().nonnegative(), socialCountSchema.nullable(), socialCountSchema.nullable(),
  ] as const;
  const decoded = decodeCursor("discover", cursor);
  const money = z.number().nonnegative().nullable();
  const withProgress = [...common, socialCountSchema.nullable(), money, socialCountSchema.max(10_000).nullable(), money, socialCountSchema.nullable()] as const;
  const current = z.tuple([z.literal(VERSION), ...withProgress, z.boolean(), z.literal(true)]).safeParse(decoded);
  if (current.success) {
    const [, , coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd, progressBps, marketCapUsd, lastTradeMs, idle, recentlyTraded] = current.data;
    return { sort, coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd, progressBps, marketCapUsd, lastTradeMs, idle, recentlyTraded };
  }
  const withoutRecent = z.tuple([z.literal(VERSION_WITHOUT_RECENT), ...withProgress, z.boolean()]).safeParse(decoded);
  if (withoutRecent.success) {
    const [, , coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd, progressBps, marketCapUsd, lastTradeMs, idle] = withoutRecent.data;
    return { sort, coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd, progressBps, marketCapUsd, lastTradeMs, idle };
  }
  const withoutIdle = z.tuple([z.literal(VERSION_WITHOUT_IDLE), ...withProgress]).safeParse(decoded);
  if (withoutIdle.success) {
    const [, , coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd, progressBps, marketCapUsd, lastTradeMs] = withoutIdle.data;
    return { sort, coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd, progressBps, marketCapUsd, lastTradeMs };
  }
  const withoutProgress = z.tuple([z.literal(VERSION_WITHOUT_PROGRESS), ...common, socialCountSchema.nullable(), money]).safeParse(decoded);
  if (withoutProgress.success) {
    const [, , coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd] = withoutProgress.data;
    return { sort, coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd };
  }
  const withoutFdv = z.tuple([z.literal(VERSION_WITHOUT_FDV), ...common, socialCountSchema.nullable()]).safeParse(decoded);
  if (withoutFdv.success) {
    const [, , coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders] = withoutFdv.data;
    return { sort, coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders, fdvUsd: null };
  }
  const older = sort === "held" ? null : z.tuple([z.literal(VERSION_WITHOUT_HOLDERS), ...common]).safeParse(decoded);
  if (!older?.success) throw invalidCursor();
  const [, , coinType, score, breadth, activity, recency, volume, latestMs, launchedMs] = older.data;
  return { sort, coinType, score, breadth, activity, recency, volume, latestMs, launchedMs, holders: null, fdvUsd: null };
}

/** The cursor's candidate, as the order compares it. */
export function rankableOfCursor(cursor: HomeCursor): Rankable {
  return { coinType: cursor.coinType, score: cursor.score, inputs: { breadth: cursor.breadth, activity: cursor.activity, recency: cursor.recency, volume: cursor.volume }, latestMs: cursor.latestMs, launchedMs: cursor.launchedMs, holders: cursor.holders ?? null, fdvUsd: cursor.fdvUsd ?? null,
    progressBps: cursor.progressBps ?? null, marketCapUsd: cursor.marketCapUsd ?? null, lastTradeMs: cursor.lastTradeMs ?? null,
    ...(cursor.idle !== undefined && { idle: cursor.idle }), ...(cursor.recentlyTraded && { recentlyTraded: true }) };
}

export function cursorOf(sort: HomeSort, last: Rankable): string {
  return encodeHomeCursor({ sort, coinType: last.coinType, score: last.score, breadth: last.inputs.breadth, activity: last.inputs.activity, recency: last.inputs.recency, volume: last.inputs.volume, latestMs: last.latestMs, launchedMs: last.launchedMs, holders: last.holders ?? null, fdvUsd: last.fdvUsd ?? null,
    progressBps: last.progressBps ?? null, marketCapUsd: last.marketCapUsd ?? null, lastTradeMs: last.lastTradeMs ?? null, idle: isIdle(last),
    ...(last.recentlyTraded && { recentlyTraded: true }) });
}

function placementOrder<Candidate>(sorted: readonly Candidate[], limit: number, lift?: PromotedLift<Candidate>) {
  // Only the ordinary source can supply a leader or a keeper. Admit quiet
  // additions strictly through a free paid seat, after the organic list so
  // they cannot displace its first coin even in a short or idle market.
  const only = lift?.promotedOnly;
  const organic = only && lift ? sorted.filter((row) => !only.has(lift.keyOf(row))) : sorted;
  const promoted = liftable(sorted, organic, limit, lift);
  const ordered = only && lift
    ? [...organic, ...sorted.filter((row) => only.has(lift.keyOf(row)) && promoted.includes(lift.keyOf(row)))]
    : sorted;
  return { organic, promoted, ordered };
}

/**
 * One page of an ordered candidate list: every candidate strictly after the
 * cursor in the sort's order, the first `limit`, and the next cursor when the
 * list went on. Candidates that moved above the cursor since the previous
 * read are skipped (never shown twice); a client drops any repeat by id.
 * `ranked` counts the candidates with data on the sort's keys (`hasSortData`),
 * which lead the order.
 *
 * `lift` carries Trending's paid spots (`promotedOrder`): on the first page the
 * coins that bought one are moved into spots 2 to 5, spot 1 is left to whatever
 * earned it, and the rows they pass move down. The later pages leave those
 * coins out, so nothing shows twice and nothing is skipped.
 */
export function pageOf<Candidate extends Rankable>(
  candidates: readonly Candidate[],
  sort: HomeSort,
  cursor: HomeCursor | null,
  limit: number,
  pageNumber = 1,
  lift?: PromotedLift<Candidate>,
): Readonly<{ page: readonly Candidate[]; nextCursor: string | null; pageNumber: number; pages: number; total: number; ranked: number }> {
  const order = homeOrder(sort);
  const sorted = [...candidates].sort(order);
  const { organic, promoted, ordered } = placementOrder(sorted, limit, lift);
  const first = cursor === null && pageNumber === 1;
  // Every promoted coin the arranged first page puts somewhere other than its
  // earned place: the ones lifted from below, and the keepers already inside
  // the spots. A keeper is pinned to the spot it earned, which pushes an
  // organic row past the end of the page, so the later pages owe that row a
  // place exactly as they owe one to the rows a lift passed. Counting only the
  // lifted coins would skip it.
  const moved = promoted.length === 0 ? [] : [...promoted, ...keepers(organic, lift!)];
  // A coin the first page moved is left out of the later pages, so no coin
  // shows twice, and the rows it passed are not skipped: the later pages start
  // that many rows earlier.
  const base = moved.length === 0 || first ? ordered : ordered.filter((candidate) => !moved.includes(lift!.keyOf(candidate)));
  const after = cursor === null ? base : base.filter((candidate) => order(candidate, rankableOfCursor(cursor)) > 0);
  const start = cursor === null ? Math.max(0, (pageNumber - 1) * limit - (first ? 0 : moved.length)) : 0;
  // `promotedOrder` needs every promoted coin, not only the ones being lifted:
  // a promoted coin that earned a place inside the spots is a keeper it must
  // leave alone, and it can only recognise one if it is in the list.
  const arranged = promoted.length > 0 && first ? promotedOrder(after, lift!.promoted, lift!.keyOf, organic) : after;
  const page = arranged.slice(start, start + limit);
  // The cursor is the last row the page shows in the sort's own order: never a
  // coin the arrangement moved, whose place in that order the page has not
  // reached, which would skip everything between.
  const last = [...page].reverse().find((candidate) => !moved.includes(lift ? lift.keyOf(candidate) : ""));
  return {
    page,
    nextCursor: after.length > start + limit && last ? cursorOf(sort, last) : null,
    pageNumber: cursor === null ? pageNumber : 1,
    pages: Math.max(1, Math.ceil(ordered.length / limit)),
    total: ordered.length,
    ranked: ordered.filter((candidate) => hasSortData(sort, candidate)).length,
  };
}

/**
 * The paid spots on Trending (`contracts/promotions.ts`): which coins hold one
 * and how to read a candidate's coin key. Only the sort Home opens on carries
 * it; every other sort and every filtered view is ranked as it always was.
 */
export type PromotedLift<Candidate> = Readonly<{
  promoted: readonly string[];
  keyOf: (candidate: Candidate) => string;
  promotedOnly?: ReadonlySet<string>;
}>;

/**
 * The promoted coins an ordered list moves. None when no spot is bought, when
 * the sort is not the one Home opens on, or when the page is too short to hold
 * the paid spots and the rows they displace.
 */
function keepers<Candidate>(ordered: readonly Candidate[], lift: PromotedLift<Candidate>): readonly string[] {
  return ordered.slice(0, PROMOTED_TOP).map(lift.keyOf).filter((key) => lift.promoted.includes(key));
}

function liftable<Candidate>(ordered: readonly Candidate[], organic: readonly Candidate[], limit: number, lift: PromotedLift<Candidate> | undefined): readonly string[] {
  if (!lift || lift.promoted.length === 0 || limit <= PROMOTION_SPOTS.length) return [];
  return promotionsToLift(ordered, lift.promoted, lift.keyOf, organic);
}

/**
 * Whether a candidate passes the query's filters and stage. Unknown is never
 * a pass: a coin with no launch time fails an age filter, a curve with no
 * known progress is not on Graduating.
 */
export function passesFilters(
  query: Pick<HomeQuery, "minParticipants" | "age" | "tradable" | "knownDeployer" | "stage">,
  candidate: Readonly<{ participants: number; launchedMs: number | null; tradable: boolean; knownDeployer: boolean; graduated: boolean; progressBps: number | null; nowMs: number }>,
): boolean {
  // Only a curve still filling has a progress; one with an unknown target is never on Graduating.
  if (query.stage === "almost" && candidate.progressBps == null) return false;
  if (query.stage === "graduated" && !candidate.graduated) return false;
  if (candidate.participants < query.minParticipants) return false;
  if (query.tradable && !candidate.tradable) return false;
  if (query.knownDeployer && !candidate.knownDeployer) return false;
  const span = HOME_AGE_MS[query.age];
  if (span !== null && (candidate.launchedMs === null || candidate.nowMs - candidate.launchedMs > span)) return false;
  return true;
}

const invalid = (parameter: string) => new SocialRouteError("invalid_parameter", { extra: { parameter } });

function single(params: URLSearchParams, name: string): string | null {
  return socialSingle(params, name);
}

/** `min_participants`: absent is 0; else an integer from 0 to `HOME_MIN_PARTICIPANTS_MAX`. */
function parseMinParticipants(raw: string | null): number {
  return socialParameter(z.string().regex(/^(0|[1-9][0-9]{0,4})$/).transform(Number).pipe(z.number().max(HOME_MIN_PARTICIPANTS_MAX)).nullable().transform((value) => value ?? 0), raw, "min_participants");
}

/** `limit`: absent is the default; else an integer from 1 to `HOME_PAGE_MAX`. */
function parseLimit(raw: string | null): number {
  return socialParameter(z.string().regex(/^[1-9][0-9]?$/).transform(Number).pipe(z.number().max(HOME_PAGE_MAX)).nullable().transform((value) => value ?? HOME_DEFAULT_QUERY.limit), raw, "limit");
}

/** `page`: absent is 1; else an integer from 1 to `HOME_PAGE_LAST`. */
function parsePage(raw: string | null): number {
  return socialParameter(z.string().regex(/^[1-9][0-9]{0,3}$/).transform(Number).pipe(z.number().max(HOME_PAGE_LAST)).nullable().transform((value) => value ?? 1), raw, "page");
}

/** `1` or `0`, absent meaning `0`; anything else refused. */
function parseFlag(raw: string | null, parameter: "tradable" | "known_deployer" | "ranked" | "hide_zero_trades"): boolean {
  socialParameter(z.enum(["1", "0"]).nullable(), raw, parameter);
  return raw === "1";
}

/** One of `allowed`, or the default when absent; anything else refused. */
function parseChoice<Value extends string>(raw: string | null, fallback: Value, allowed: (value: unknown) => value is Value, parameter: string): Value {
  if (raw === null) return fallback;
  if (!allowed(raw)) throw invalid(parameter);
  return raw;
}

/** Only an explicitly opted-in 24h Trending request uses the narrower selection. */
export type DiscoverQuery = HomeQuery & Readonly<{ hideZeroTrades?: true }>;

/**
 * The Discover query (contract in `contracts/home.ts`): each parameter at
 * most once, absent means its default, anything else `invalid_parameter`
 * naming it. Numeric ranges are validated as integers in their bounds; a
 * malformed range is refused, never clamped.
 */
export function parseHomeQuery(params: URLSearchParams): DiscoverQuery {
  const cursor = single(params, "cursor");
  if (cursor !== null && cursor.length === 0) throw invalid("cursor");
  const page = parsePage(single(params, "page"));
  if (cursor !== null && page > 1) throw invalid("page");
  const sort = parseChoice(single(params, "sort"), HOME_DEFAULT_QUERY.sort, isHomeSort, "sort");
  // Every order takes Trending's windows: its tab sorts by market cap and age too, and one window's read is shared by every sort.
  const window = parseChoice<HomeTrendingWindow>(single(params, "window"), HOME_DEFAULT_QUERY.window, isHomeTrendingWindow, "window");
  const stage = parseChoice(single(params, "stage"), HOME_DEFAULT_QUERY.stage, isHomeStage, "stage");
  // Only filter on a count the request already asks to display. The opt-in alone adds no DEX read.
  const hideZeroTrades = parseFlag(single(params, "hide_zero_trades"), "hide_zero_trades")
    && window === "24h" && stage === "all" && isTrendingSort(sort) && params.get(HOME_DEX_SWAPS_PARAM) === "1";
  return {
    window,
    sort,
    stage,
    ...(hideZeroTrades ? { hideZeroTrades: true } : {}),
    minParticipants: parseMinParticipants(single(params, "min_participants")),
    age: parseChoice(single(params, "age"), HOME_DEFAULT_QUERY.age, isHomeAge, "age"),
    tradable: parseFlag(single(params, "tradable"), "tradable"),
    knownDeployer: parseFlag(single(params, "known_deployer"), "known_deployer"),
    limit: parseLimit(single(params, "limit")),
    page,
    cursor,
    ...(parseFlag(single(params, "ranked"), "ranked") ? { ranked: true } : {}),
  };
}
